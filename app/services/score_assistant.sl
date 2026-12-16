# The editor's AI assistant: chord symbols for a melody, a harmonization,
# improvements, or what the person asks, done to a score by the AI model of
# their account or the server's (AiClient). It answers an explanation for a
# musician and the whole new score; the score is engraved before it is
# handed on, and the model asked once more with the engraver's words when it
# is refused. Nothing changes in the score until the person applies it.

const SCORE_ASSISTANT_SOURCE_LIMIT = 60000
# The longest list of what an audio import heard, in characters.
const SCORE_ASSISTANT_HEARD_LIMIT = 60000

const SCORE_ASSISTANT_TASKS = {
  "chords": "Add chord symbols to the melody, the harmony moving at a pace that suits the tune, "
  + "in a style that suits it. Do not change any note.",
  "harmonize": "Harmonize the melody: keep it exactly as it is, and write an accompaniment under it, "
  + "a piano part (\\new PianoStaff) unless the request names other voices or instruments. "
  + "Follow good voice leading, and add chord symbols when they help.",
  "improve": "Suggest improvements to this score (melody, harmony, voice leading, rhythm, dynamics, "
  + "articulations, phrasing) and apply the ones you are surest of. "
  + "In the explanation, name each change with its bar number.",
  "audio": "A machine wrote this score from a recording. Correct what it got wrong about the rhythm (a beat "
  + "halved or doubled, a wrong metre or upbeat, ragged ties, false short rests between notes that are held), "
  + "which staff a note belongs to, spurious notes (a harmonic of a lower note, a doubled attack) and missing "
  + "ones the recording supports. When the bass and the harmony change only every two bars or slower all "
  + "along, the beat found is an eighth: halve the tempo and write each two bars as one. The players were "
  + "slightly irregular: write the simple notation a musician "
  + "would. Do not make music up, and do not quote a piece from memory: every note must be supported by what "
  + "was heard. Keep the same staves, in the same order, and every \\transposition, unless the request names the "
  + "instruments: then write a staff for each, in the order named, with its clef (a \\transposition for a "
  + "transposing one), and give each the notes heard that it plays. A sung or melody staff gets the tune: "
  + "the line that moves above or through the accompaniment, never the notes a pad or a keyboard holds or "
  + "repeats under it; where the tune is not heard clearly, write rests and say so. Notes heard marked "
  + "\"voice\" were heard in the singer's voice, separated from the band: they are the tune. A drum staff is a "
  + "\\new DrumStaff \\drummode staff (bd, sn, hh, hho, cymc) written from the drum strikes heard, "
  + "on the beat they fall on. Never fill a staff with rests alone: leave out an instrument nothing heard "
  + "belongs to, and say why. Keep the length of the "
  + "recording: no bar repeated, added or dropped but for a metre or beat corrected, and as many bars in each "
  + "staff. In the explanation, name what you changed, and what stays unsure.",
  "ask": "Do what the request asks with this score."
}

const SCORE_ASSISTANT_PROMPT = """
You are a music arranger. Here is a score, in LilyPond, for the eui-score engraver:

```lilypond
{SOURCE}
```

{TASK}
{HEARD}{REQUEST}
Answer with a short explanation for a musician, in the language of the request
(English when there is none): what you did and why, in a few sentences or a
short list. Then write the whole new score as one ```lilypond block. Keep the
\header, the parts and every bar you were not asked to change. Write only
LilyPond the engraver reads: \score, \new Staff, \new PianoStaff,
\new ChoirStaff, \new DrumStaff \drummode, \relative, \key, \time, \clef, \tempo, dynamics, slurs,
ties, \addlyrics, voices with << { … } \\ { … } >>. Write a chord symbol as
a mark above the melody note it starts on, c'4^"Am7" (the editor reads them
so), never as a \new ChordNames staff.
"""

# What comes before the list of what an audio import heard.
const SCORE_ASSISTANT_HEARD = "What the machine heard, in seconds, each note's confidence 35 to 120 (the score was "
+ "written from it, harmonics and doubled attacks included):"

class ScoreAssistant
  static def actions
    SCORE_ASSISTANT_TASKS.keys
  end

  # `action` done to `source` with `settings`: {"source", "explanation"} or
  # {"error"}. `progress(phase, text, thought)` is told as the answer comes
  # (AiClient.ask, #973), the second answer's too when the first is refused.
  # `heard`: what the audio import heard, for "audio" (#1216).
  static def suggest(source, action, request, settings, progress = nil, heard = nil, client = AiClient)
    turns = ScoreAssistant.turns(source, action, request, heard)
    first = ScoreAssistant.parsed(client.ask(settings, turns, progress))
    return first unless first["error"].nil?

    problem = AiClient.problem(first["source"])
    return first if problem.nil?

    again = turns + [
      {"role": "assistant", "text": first["raw"]},
      {"role": "user", "text": "The engraver refused that score: #{problem}. Answer again, the whole score corrected."}
    ]
    second = ScoreAssistant.parsed(client.ask(settings, again, progress))
    return second unless second["error"].nil?

    unengraved = {"error": "The AI answered with a score that cannot be drawn. Try again, or ask differently."}
    return unengraved unless AiClient.problem(second["source"]).nil?

    second
  end

  # The first message: the score, the task, what was heard of it, the
  # person's request.
  static def turns(source, action, request, heard = nil)
    list = heard.to_s.trim
    notes = action != "audio" || list.blank? ? "" : "#{SCORE_ASSISTANT_HEARD}\n#{list}\n"
    asked = request.to_s.trim.blank? ? "" : "The request: #{request.to_s.trim}\n"
    text = SCORE_ASSISTANT_PROMPT.trim.replace("{SOURCE}", source.trim).replace(
      "{TASK}",
      SCORE_ASSISTANT_TASKS[action]
    ).replace("{HEARD}", notes).replace("{REQUEST}", asked)
    [{"role": "user", "text": text}]
  end

  # The model's answer split: the explanation before its first ``` fence,
  # the score in its last ```lilypond block. {"source", "explanation",
  # "raw"} or {"error"}.
  static def parsed(answer)
    return answer unless answer["error"].nil?

    text = answer["text"].to_s
    pieces = text.split("```")
    fenced = (0 ... pieces.length).filter do |i|
      i % 2 == 1 && (pieces[i].starts_with?("lilypond") || pieces[i].starts_with?("ly\n"))
    end
    return {"error": "The AI answered without a score. Try again, or ask differently."} if fenced.length == 0

    block = pieces[fenced[fenced.length - 1]]
    body = block.substring(block.index_of("\n") + 1, block.length).trim
    return {"error": "The AI answered without a score. Try again, or ask differently."} if body.blank?

    {
      "source": body,
      "explanation": pieces[0].trim,
      "raw": text
    }
  end

  # The score in an answer still being written (#973): what follows its last
  # ```lilypond line, up to a closing fence if one came; "" before any.
  static def draft_of(text)
    lines = text.to_s.split("\n")
    opened = (0 ... lines.length).filter do |i|
      line = lines[i].trim
      line.starts_with?("```lilypond") || line == "```ly"
    end
    return "" if opened.length == 0

    body = lines.slice(opened[opened.length - 1] + 1, lines.length)
    closing = (0 ... body.length).filter do |i|
      body[i].trim.starts_with?("```")
    end
    body = body.slice(0, closing[0]) if closing.length > 0
    body.join("\n")
  end
end
