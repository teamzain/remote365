#include <d3d11.h>
#include <dxgi1_2.h>
#include <dxgi1_5.h>
#include <iostream>
#include <napi.h>
#include <vector>
#include <windows.h>
#include <timeapi.h>

using namespace Napi;

// Walk every adapter's desktop outputs in DXGI order and call fn(globalIndex,
// adapter, output, desc) for each; fn returns true to stop. Outputs that are
// not part of the desktop are skipped so indices stay dense.
template <typename Fn> static void ForEachDesktopOutput(Fn fn) {
  IDXGIFactory1 *factory = nullptr;
  if (FAILED(CreateDXGIFactory1(__uuidof(IDXGIFactory1), (void **)&factory)))
    return;
  UINT globalIndex = 0;
  bool stop = false;
  IDXGIAdapter1 *adapter = nullptr;
  for (UINT a = 0; !stop && factory->EnumAdapters1(a, &adapter) != DXGI_ERROR_NOT_FOUND; ++a) {
    IDXGIOutput *output = nullptr;
    for (UINT o = 0; !stop && adapter->EnumOutputs(o, &output) != DXGI_ERROR_NOT_FOUND; ++o) {
      DXGI_OUTPUT_DESC desc = {};
      if (SUCCEEDED(output->GetDesc(&desc)) && desc.AttachedToDesktop) {
        stop = fn(globalIndex, a, adapter, output, desc);
        ++globalIndex;
      }
      output->Release();
    }
    adapter->Release();
  }
  factory->Release();
}

// Find desktop output number `globalIndex`. On success the caller owns one
// reference to each of *outAdapter and *outOutput.
static bool FindOutput(UINT globalIndex, IDXGIAdapter1 **outAdapter, IDXGIOutput **outOutput) {
  bool found = false;
  ForEachDesktopOutput([&](UINT index, UINT, IDXGIAdapter1 *adapter, IDXGIOutput *output, const DXGI_OUTPUT_DESC &) {
    if (index != globalIndex) return false;
    adapter->AddRef();
    output->AddRef();
    *outAdapter = adapter;
    *outOutput = output;
    found = true;
    return true;
  });
  return found;
}

class DXGICapture {
public:
  DXGICapture()
      : device(nullptr), context(nullptr), duplication(nullptr),
        stagingTexture(nullptr), currentOutputIndex(UINT_MAX), hasCapturedFrame(false) {}
  // No Cleanup() here on purpose. The only instance is a process-lifetime
  // global, so a destructor would run during process exit: under the loader
  // lock, after other threads are gone, with third-party DLLs that hook D3D
  // (audio/GPU overlays such as NahimicOSD.dll, nvspcap64.dll) still loaded.
  // Releasing a desktop duplication + D3D11 device there hung the whole
  // process in the graphics driver on a field machine (PUREVOIP-4): the
  // process could not exit or be killed, kept its files locked, and every
  // update failed with "Remote 365 cannot be closed". Callers release
  // explicitly via Release() while the process is healthy; anything still
  // open at exit is reclaimed by the kernel.
  ~DXGICapture() {}

  // Explicit teardown, called from JS on the main thread before quitting (and
  // whenever capture is idle). Safe to call repeatedly; the next capture
  // re-initialises.
  void Release() { Cleanup(); }

  bool Initialize(UINT outputIndex) {
    if (duplication && currentOutputIndex == outputIndex)
      return true;

    if (duplication)
      Cleanup();

    // outputIndex counts the desktop outputs of EVERY adapter, in DXGI order
    // (see FindOutput / listOutputs). It used to index only the outputs of
    // the default adapter, so on a laptop whose own panel hangs off the iGPU
    // and whose external screens hang off the dGPU, some screens could not be
    // captured at all, and the index never matched Electron's display order:
    // the viewer saw one screen while the mouse moved on another (field
    // report, 2026-12-05, laptop + 2 screens). The device must be created on
    // the adapter that owns the output, or DuplicateOutput fails.
    IDXGIAdapter1 *dxgiAdapter = nullptr;
    IDXGIOutput *dxgiOutput = nullptr;
    if (!FindOutput(outputIndex, &dxgiAdapter, &dxgiOutput))
      return false;

    HRESULT hr = D3D11CreateDevice(dxgiAdapter, D3D_DRIVER_TYPE_UNKNOWN, nullptr,
                                   0, nullptr, 0, D3D11_SDK_VERSION, &device,
                                   nullptr, &context);
    dxgiAdapter->Release();
    if (FAILED(hr)) {
      dxgiOutput->Release();
      return false;
    }

    // Prefer DuplicateOutput1 (Win10 1703+) with an explicit BGRA8 format list.
    // On HDR displays the desktop surface is R16G16B16A16_FLOAT (8 bytes/px);
    // the legacy DuplicateOutput hands that straight back and the downstream
    // pipeline — which assumes 4-byte BGRA — produces garbage/black frames.
    // DuplicateOutput1 makes the OS tone-map HDR down to BGRA8 for us. Every
    // Windows build that can enable HDR also has IDXGIOutput5, so the legacy
    // fallback below only ever runs on SDR-only systems where BGRA8 is native.
    IDXGIOutput5 *dxgiOutput5 = nullptr;
    hr = dxgiOutput->QueryInterface(__uuidof(IDXGIOutput5),
                                    (void **)&dxgiOutput5);
    if (SUCCEEDED(hr)) {
      const DXGI_FORMAT supportedFormats[] = {DXGI_FORMAT_B8G8R8A8_UNORM};
      hr = dxgiOutput5->DuplicateOutput1(device, 0, 1, supportedFormats,
                                         &duplication);
      if (SUCCEEDED(hr)) {
        dxgiOutput5->GetDesc(&outputDesc);
        currentOutputIndex = outputIndex;
      }
      dxgiOutput5->Release();
      if (SUCCEEDED(hr)) {
        dxgiOutput->Release();
        return true;
      }
      // fall through to the legacy duplication path
    }

    IDXGIOutput1 *dxgiOutput1 = nullptr;
    hr = dxgiOutput->QueryInterface(__uuidof(IDXGIOutput1),
                                    (void **)&dxgiOutput1);
    dxgiOutput->Release();
    if (FAILED(hr))
      return false;

    hr = dxgiOutput1->DuplicateOutput(device, &duplication);
    if (SUCCEEDED(hr)) {
        dxgiOutput1->GetDesc(&outputDesc);
        currentOutputIndex = outputIndex;
    }
    dxgiOutput1->Release();
    if (FAILED(hr))
      return false;

    return true;
  }

  Napi::Value Capture(const Napi::CallbackInfo &info) {
    Napi::Env env = info.Env();
    UINT outputIndex = 0;
    if (info.Length() > 0 && info[0].IsNumber()) {
      outputIndex = info[0].As<Napi::Number>().Uint32Value();
    }

    if (!Initialize(outputIndex)) {
      Napi::Error::New(env, "Failed to initialize DXGI")
          .ThrowAsJavaScriptException();
      return env.Null();
    }

    IDXGIResource *desktopResource = nullptr;
    DXGI_OUTDUPL_FRAME_INFO frameInfo;
    // Non-blocking capture
    HRESULT hr = duplication->AcquireNextFrame(0, &frameInfo, &desktopResource);

    if (hr == DXGI_ERROR_WAIT_TIMEOUT) {
      return env.Null();
    }

    if (FAILED(hr)) {
      Cleanup(); // Reset on error
      return env.Null();
    }

    // DXGI wakes for pointer movement even when no desktop pixels changed.
    // The viewer draws the cursor from a separate metadata channel; avoid a
    // full GPU readback, BGRA copy and encode just to move that cursor.
    // Always deliver the first frame after initialization for decoder bootstrap.
    if (hasCapturedFrame && frameInfo.LastPresentTime.QuadPart == 0 &&
        frameInfo.AccumulatedFrames == 0 && frameInfo.TotalMetadataBufferSize == 0) {
      desktopResource->Release();
      duplication->ReleaseFrame();
      return env.Null();
    }

    ID3D11Texture2D *acquireTexture = nullptr;
    hr = desktopResource->QueryInterface(__uuidof(ID3D11Texture2D),
                                         (void **)&acquireTexture);
    desktopResource->Release();
    if (FAILED(hr)) {
      duplication->ReleaseFrame();
      return env.Null();
    }

    D3D11_TEXTURE2D_DESC desc;
    acquireTexture->GetDesc(&desc);

    // Reuse or create staging texture
    if (stagingTexture) {
      D3D11_TEXTURE2D_DESC currentStagingDesc;
      stagingTexture->GetDesc(&currentStagingDesc);
      if (currentStagingDesc.Width != desc.Width ||
          currentStagingDesc.Height != desc.Height) {
        stagingTexture->Release();
        stagingTexture = nullptr;
      }
    }

    if (!stagingTexture) {
      D3D11_TEXTURE2D_DESC stagingDesc = desc;
      stagingDesc.Usage = D3D11_USAGE_STAGING;
      stagingDesc.BindFlags = 0;
      stagingDesc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
      stagingDesc.MiscFlags = 0;

      hr = device->CreateTexture2D(&stagingDesc, nullptr, &stagingTexture);
      if (FAILED(hr)) {
        acquireTexture->Release();
        duplication->ReleaseFrame();
        return env.Null();
      }
    }

    context->CopyResource(stagingTexture, acquireTexture);
    acquireTexture->Release();
    duplication->ReleaseFrame();

    D3D11_MAPPED_SUBRESOURCE mapped;
    hr = context->Map(stagingTexture, 0, D3D11_MAP_READ, 0, &mapped);
    if (FAILED(hr)) {
      return env.Null();
    }

    Napi::Object result = Napi::Object::New(env);
    result.Set("width", desc.Width);
    result.Set("height", desc.Height);

    size_t bufferSize = desc.Width * desc.Height * 4;
    // The stream worker supplies a small ring of exact-sized Buffers. Reusing
    // them avoids allocating and later garbage-collecting 8 MB per 1080p frame
    // (roughly 500 MB/s of allocation churn at 60 fps). Callers that do not
    // provide a buffer retain the original allocation behavior.
    Napi::Buffer<uint8_t> buffer =
        (info.Length() > 1 && info[1].IsBuffer() &&
         info[1].As<Napi::Buffer<uint8_t>>().Length() == bufferSize)
            ? info[1].As<Napi::Buffer<uint8_t>>()
            : Napi::Buffer<uint8_t>::New(env, bufferSize);

    uint8_t *dest = buffer.Data();
    uint8_t *src = (uint8_t *)mapped.pData;
    uint32_t targetPitch = desc.Width * 4;

    if (mapped.RowPitch == targetPitch) {
      memcpy(dest, src, bufferSize);
    } else {
      for (unsigned int y = 0; y < desc.Height; ++y) {
        memcpy(dest + (y * targetPitch), src + (y * mapped.RowPitch),
               targetPitch);
      }
    }

    context->Unmap(stagingTexture, 0);

    // ── Mouse Cursor Compositing ───────────────────────────────────────────
    // Keep the desktop frame cursor-free. The viewer draws one cursor overlay
    // from cursor metadata so movement is smoother and never duplicated.
    // ───────────────────────────────────────────────────────────────────────

    result.Set("data", buffer);
    hasCapturedFrame = true;
    return result;
  }

private:
  void Cleanup() {
    hasCapturedFrame = false;
    if (stagingTexture) {
      stagingTexture->Release();
      stagingTexture = nullptr;
    }
    if (duplication) {
      duplication->Release();
      duplication = nullptr;
    }
    if (context) {
      context->Release();
      context = nullptr;
    }
    if (device) {
      device->Release();
      device = nullptr;
    }
  }

  ID3D11Device *device;
  ID3D11DeviceContext *context;
  IDXGIOutputDuplication *duplication;
  ID3D11Texture2D *stagingTexture;
  DXGI_OUTPUT_DESC outputDesc;
  UINT currentOutputIndex;
  bool hasCapturedFrame;
};

// Heap-allocated and never deleted: see ~DXGICapture. A plain global would
// still get its destructor run by the CRT at exit.
DXGICapture* g_capture = new DXGICapture();

Napi::Value CaptureFrame(const Napi::CallbackInfo& info) {
  return g_capture->Capture(info);
}

// Release the desktop duplication and D3D11 device now. Returns undefined.
Napi::Value DxgiRelease(const Napi::CallbackInfo& info) {
  g_capture->Release();
  return info.Env().Undefined();
}

// Return the host's current mouse cursor SHAPE as a CSS-cursor name, so the viewer can
// mirror it (I-beam over text, hand over links, resize arrows, etc.). Compares the live
// cursor handle against the standard system cursors; custom cursors fall back to "default".
Napi::Value GetCursorType(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  const char* type = "default";
  CURSORINFO ci; ci.cbSize = sizeof(ci);
  if (GetCursorInfo(&ci) && (ci.flags & CURSOR_SHOWING) && ci.hCursor) {
    HCURSOR h = ci.hCursor;
    if      (h == LoadCursor(nullptr, IDC_IBEAM))       type = "text";
    else if (h == LoadCursor(nullptr, IDC_HAND))        type = "pointer";
    else if (h == LoadCursor(nullptr, IDC_SIZEALL))     type = "move";
    else if (h == LoadCursor(nullptr, IDC_SIZENS))      type = "ns-resize";
    else if (h == LoadCursor(nullptr, IDC_SIZEWE))      type = "ew-resize";
    else if (h == LoadCursor(nullptr, IDC_SIZENWSE))    type = "nwse-resize";
    else if (h == LoadCursor(nullptr, IDC_SIZENESW))    type = "nesw-resize";
    else if (h == LoadCursor(nullptr, IDC_WAIT))        type = "wait";
    else if (h == LoadCursor(nullptr, IDC_APPSTARTING)) type = "progress";
    else if (h == LoadCursor(nullptr, IDC_CROSS))       type = "crosshair";
    else if (h == LoadCursor(nullptr, IDC_NO))          type = "not-allowed";
    else if (h == LoadCursor(nullptr, IDC_HELP))        type = "help";
  }
  return Napi::String::New(env, type);
}

// Raise (or release) the process timer resolution to 1ms. Windows quantizes
// timers to ~15.6ms by default, which makes a 33ms-paced capture loop tick at
// alternating ~31/47ms intervals — the screen gets SAMPLED unevenly while the
// stream's timestamps claim a perfect cadence, and the viewer sees juddery,
// unstable motion no jitter buffer can repair. Media apps (Chromium during
// playback, OBS, Discord) request 1ms while capturing for exactly this reason.
static bool g_highResTimersActive = false;
Napi::Value SetHighResTimers(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  bool enable = true;
  if (info.Length() > 0 && info[0].IsBoolean()) enable = info[0].As<Napi::Boolean>().Value();
  if (enable && !g_highResTimersActive) {
    g_highResTimersActive = (timeBeginPeriod(1) == TIMERR_NOERROR);
  } else if (!enable && g_highResTimersActive) {
    timeEndPeriod(1);
    g_highResTimersActive = false;
  }
  return Napi::Boolean::New(env, g_highResTimersActive);
}

// listOutputs() -> [{ index, adapter, adapterName, deviceName, left, top,
// right, bottom, rotation }]. Coordinates are DXGI DesktopCoordinates, i.e.
// physical pixels on the Windows virtual desktop. The host matches these
// against each Electron display's physical rect to pick the index it passes
// to captureFrame, so the captured screen is the one the mouse is mapped to.
Napi::Value ListOutputs(const Napi::CallbackInfo &info) {
  Napi::Env env = info.Env();
  Napi::Array result = Napi::Array::New(env);
  // DesktopCoordinates are DPI-virtualised for a DPI-unaware caller (a 3440 px
  // wide screen at 150 % reads as 2293). Electron's processes are per-monitor
  // aware already; this makes the answer physical for any caller (Win10 1607+).
  typedef DPI_AWARENESS_CONTEXT(WINAPI * SetCtxFn)(DPI_AWARENESS_CONTEXT);
  SetCtxFn setCtx = (SetCtxFn)GetProcAddress(GetModuleHandleW(L"user32.dll"), "SetThreadDpiAwarenessContext");
  DPI_AWARENESS_CONTEXT previous = setCtx ? setCtx(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) : nullptr;
  ForEachDesktopOutput([&](UINT index, UINT adapterIndex, IDXGIAdapter1 *adapter, IDXGIOutput *, const DXGI_OUTPUT_DESC &desc) {
    DXGI_ADAPTER_DESC1 adesc = {};
    adapter->GetDesc1(&adesc);
    Napi::Object o = Napi::Object::New(env);
    o.Set("index", Napi::Number::New(env, index));
    o.Set("adapter", Napi::Number::New(env, adapterIndex));
    o.Set("adapterName", Napi::String::New(env, (const char16_t *)adesc.Description));
    o.Set("deviceName", Napi::String::New(env, (const char16_t *)desc.DeviceName));
    o.Set("left", Napi::Number::New(env, desc.DesktopCoordinates.left));
    o.Set("top", Napi::Number::New(env, desc.DesktopCoordinates.top));
    o.Set("right", Napi::Number::New(env, desc.DesktopCoordinates.right));
    o.Set("bottom", Napi::Number::New(env, desc.DesktopCoordinates.bottom));
    o.Set("rotation", Napi::Number::New(env, (int)desc.Rotation));
    result.Set(index, o);
    return false;
  });
  if (setCtx && previous) setCtx(previous);
  return result;
}

Napi::Object Init(Napi::Env env, Napi::Object exports) {
  exports.Set(Napi::String::New(env, "listOutputs"),
              Napi::Function::New(env, ListOutputs));
  exports.Set(Napi::String::New(env, "captureFrame"),
              Napi::Function::New(env, CaptureFrame));
  exports.Set(Napi::String::New(env, "release"),
              Napi::Function::New(env, DxgiRelease));
  exports.Set(Napi::String::New(env, "getCursorType"),
              Napi::Function::New(env, GetCursorType));
  exports.Set(Napi::String::New(env, "setHighResTimers"),
              Napi::Function::New(env, SetHighResTimers));
  return exports;
}

NODE_API_MODULE(capture, Init)
