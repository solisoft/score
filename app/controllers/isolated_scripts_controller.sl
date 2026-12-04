# The two scripts a worker of the audio import starts from, served with the
# site's cross-origin isolation headers (#1245): a worker of an isolated page
# starts only from a script that says it is isolated too, and the public/
# files go out without them. audio-worker.js listens to a recording, and ONNX
# Runtime's own starts its threads, which share memory only so. The modules
# they import go out as files: they need no such header.
class IsolatedScriptsController < Controller
  # The scripts served so, by name: no other file of the disk.
  static def scripts
    eui = "public/eui-score/"
    models = "public/models/basic-pitch/"
    {
      "audio-worker.js": eui + "audio-worker.js",
      "ort-wasm-simd-threaded.mjs": models + "ort-wasm-simd-threaded.mjs"
    }
  end

  # GET /isolated/:name — one of `scripts`, by name
  def show
    path = IsolatedScriptsController.scripts[params["name"].to_s]
    halt(404, "Unknown script") if path.nil?

    {
      "status": 200,
      "headers": {
        "Content-Type": "text/javascript; charset=utf-8",
        "Cross-Origin-Resource-Policy": "same-origin",
        "Cache-Control": "public, max-age=3600"
      },
      "body": slurp(path)
    }
  end
end
