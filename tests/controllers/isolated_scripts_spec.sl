# The scripts a worker of the audio import starts from (#1245), served with
# the site's cross-origin isolation headers: without them, a worker of an
# isolated page does not start. Two by name, no other file.
describe("IsolatedScriptsController") do
  describe("GET /isolated/:name") do
    test("serves the audio import's worker, as the file it is, as a script of this site alone") do
      response = get("/isolated/audio-worker.js")
      assert_eq(res_status(response), 200)
      assert_eq(res_body(response), slurp("public/eui-score/audio-worker.js"))
      assert_contains(res_header(response, "Content-Type").to_s, "text/javascript")
      assert_eq(res_header(response, "Cross-Origin-Resource-Policy").to_s, "same-origin")
    end

    test("serves ONNX Runtime's thread script, when it is there") do
      path = "public/models/basic-pitch/ort-wasm-simd-threaded.mjs"
      response = get("/isolated/ort-wasm-simd-threaded.mjs")
      if File.exists(path)
        assert_eq(res_status(response), 200)
        assert_eq(res_body(response).length, slurp(path).length)
      end
    end

    test("refuses any other name: no other file of the disk") do
      ["audio-import.js", "..%2F..%2Fconfig%2Fapplication.sl", "nmp.onnx", "app.infos", ".env"].each do |name|
        response = get("/isolated/#{name}")
        assert_eq(res_status(response), 404, name)
        assert_not(res_body(response).includes?("set_coep"), name)
      end
    end
  end

  describe("the site, cross-origin isolated") do
    test("a page says so, for the audio import's threads to share memory") do
      response = get("/playground")
      assert_eq(res_header(response, "Cross-Origin-Opener-Policy").to_s, "same-origin")
      assert_eq(res_header(response, "Cross-Origin-Embedder-Policy").to_s, "require-corp")
    end
  end
end
