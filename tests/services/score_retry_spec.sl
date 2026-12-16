# Keep the real parser and engraver. Only the provider's replies are scripted.
class ScriptedScoreClient
  new(answers)
    @answers = answers
    @requests = []
  end

  def ask(settings, turns, progress)
    @requests.push(turns)
    throw "unexpected extra request" if @requests.length > @answers.length
    @answers[@requests.length - 1]
  end

  def requests
    @requests
  end
end

const RETRY_BAD = "\\relax { c4 }"
const RETRY_GOOD = "{ c'4 d' e' f' }"

def suggested_score(client)
  ScoreAssistant.suggest(RETRY_GOOD, "improve", "", {}, nil, nil, client)
end

def score_reply(source)
  {"text": "Updated.\n```lilypond\n#{source}\n```"}
end

describe("One correction after an engraving error") do
  test("a valid first answer needs no correction") do
    assistant = ScriptedScoreClient.new([score_reply(RETRY_GOOD)])
    assert_eq(suggested_score(assistant)["source"], RETRY_GOOD)
    reader = ScriptedScoreClient.new([{"text": RETRY_GOOD}])
    assert_eq(ScoreReader.read("photo", {}, nil, reader)["source"], RETRY_GOOD)
  end

  test("the assistant keeps its full first answer and receives the engraver's reason") do
    original = score_reply(RETRY_BAD)
    client = ScriptedScoreClient.new([original, score_reply(RETRY_GOOD)])
    result = suggested_score(client)
    assert_eq(result["source"], RETRY_GOOD)
    assert_eq(result["explanation"], "Updated.")
    assert_eq(client.requests.length, 2)
    again = client.requests[1]
    assert_eq(again[1]["text"], original["text"])
    assert_contains(again[2]["text"], "relax")
  end

  test("the reader keeps the photo and resubmits the rejected notes") do
    client = ScriptedScoreClient.new([{"text": RETRY_BAD}, {"text": RETRY_GOOD}])
    assert_eq(ScoreReader.read("photo", {}, nil, client)["source"], RETRY_GOOD)
    assert_eq(client.requests.length, 2)
    again = client.requests[1]
    assert_eq(again[0]["image"], "photo")
    assert_eq(again[1]["text"], RETRY_BAD)
    assert_contains(again[2]["text"], "relax")
  end

  test("a second unreadable answer stops both flows without returning broken music") do
    bad = score_reply(RETRY_BAD)
    assistant = ScriptedScoreClient.new([bad, bad])
    assert_eq(
      suggested_score(assistant),
      {"error": "The AI answered with a score that cannot be drawn. Try again, or ask differently."}
    )
    reader = ScriptedScoreClient.new([bad, bad])
    assert_eq(
      ScoreReader.read("photo", {}, nil, reader),
      {"error": "The picture could not be read as a score. Try a sharper photo."}
    )
  end

  test("an error on the second request reaches the caller unchanged") do
    failure = {"error": "busy"}
    assistant = ScriptedScoreClient.new([score_reply(RETRY_BAD), failure])
    assert_eq(suggested_score(assistant), failure)
    reader = ScriptedScoreClient.new([{"text": RETRY_BAD}, failure])
    assert_eq(ScoreReader.read("photo", {}, nil, reader), failure)
  end
end
