//! The editor's half of the module: what is under the pointer, and edits
//! made in the LilyPond text itself.
//!
//! Every edit goes through `eui_score::edit` where it can — the functions
//! EUI's own score editor and client use — and rewrites only the characters
//! that spell a pitch or a note. Each result is engraved before it is
//! answered: an edit the engraver would refuse is refused here, with the
//! engraver's reason, and the source the page holds never becomes one it
//! cannot draw.

use std::collections::BTreeMap;
use std::fmt::Write;

use eui_score::edit::{self, Move, NotEditable};
use eui_score::parse::{self, Clef, GraceKind, Kind, Parsed};
use eui_score::{Layout, Path};
use serde_json::{json, Value};

use crate::{outline, px, rect};

/// A whole note in the editor's ticks (`WHOLE` in score-model.js), which
/// its pieces' stored velocities and automation are timed in.
pub const MODEL_WHOLE: i64 = 80640;

/// The engraver's ticks in the editor's: the engraver counts a whole as
/// `eui_score::WHOLE` (three times as many since #1029, for tuplets three
/// deep). Exact for every value the editor writes; a note three tuplets
/// deep, which it does not edit, is a fraction.
pub fn model_ticks(ticks: i64) -> Value {
    let (scaled, rest) = ((ticks * MODEL_WHOLE) / eui_score::WHOLE, (ticks * MODEL_WHOLE) % eui_score::WHOLE);
    if rest == 0 {
        json!(scaled)
    } else {
        json!(ticks as f64 * MODEL_WHOLE as f64 / eui_score::WHOLE as f64)
    }
}

/// Character positions (what the parser counts) to byte offsets.
fn byte_offsets(src: &str) -> Vec<usize> {
    src.char_indices().map(|(b, _)| b).chain(std::iter::once(src.len())).collect()
}

/// The bytes a pitch takes at the start of `s`: letters, then octave marks.
fn pitch_len(s: &str) -> usize {
    let letters = s.bytes().take_while(u8::is_ascii_alphabetic).count();
    letters + s[letters..].bytes().take_while(|b| *b == b'\'' || *b == b',').count()
}

/// Why a source cannot be edited, as the page says it, or `None`.
fn not_editable(src: &str) -> Option<&'static str> {
    match edit::item(src, usize::MAX) {
        Ok(_) => None,
        Err(NotEditable::Refused) => Some("refused"),
        Err(NotEditable::Relative) => Some("relative"),
        Err(NotEditable::Transposed) => Some("transposed"),
        Err(NotEditable::Language) => Some("language"),
    }
}

/// A note or rest numbered `item`, with the clef and key in force there and
/// the pitch of the last note before it.
struct Found<'a> {
    ev: &'a parse::Ev,
    clef: Clef,
    fifths: i64,
    previous: Option<i64>,
}

/// Every note and rest by its number: one pass, where `find` looks for one.
fn events_by_item(parsed: &Parsed) -> std::collections::HashMap<usize, &parse::Ev> {
    parsed.staves.iter().flat_map(|s| s.events.iter()).filter(|e| matches!(e.k, Kind::Note | Kind::Rest)).map(|e| (e.i, e)).collect()
}

fn find(parsed: &Parsed, item: usize) -> Option<Found<'_>> {
    for staff in &parsed.staves {
        let (mut clef, mut fifths, mut previous) = (Clef::default(), 0, None);
        for ev in &staff.events {
            match ev.k {
                Kind::Clef => clef = ev.clef,
                Kind::Key => fifths = ev.fifths,
                Kind::Note | Kind::Rest if ev.i == item => return Some(Found { ev, clef, fifths, previous }),
                Kind::Note => previous = ev.pitches.first().map(|p| p.d).or(previous),
                _ => {}
            }
        }
    }
    None
}

/// The staff's middle line as a diatonic number, for a clef.
fn middle(clef: Clef) -> i64 {
    // At the clef's own position: treble's middle line is b' (13).
    edit::at_position(clef, 0, 4).0
}

/// The pitch with step `step` nearest `near`.
fn nearest_step(step: i64, near: i64) -> i64 {
    let base = near - near.rem_euclid(7) + step;
    [base - 7, base, base + 7].into_iter().min_by_key(|d| (d - near).abs()).unwrap_or(base)
}

/// The byte range a note or rest is written in: its pitch, or `<…>` for a
/// chord, or its `r`.
fn token_span(src: &str, at_byte: usize) -> Option<std::ops::Range<usize>> {
    let rest = src.get(at_byte..)?;
    if rest.starts_with('<') {
        let close = rest.find('>')?;
        return Some(at_byte..at_byte + close + 1);
    }
    let len = pitch_len(rest);
    (len > 0).then_some(at_byte..at_byte + len)
}

/// A note's token with its duration: `d'4.`, `<c' e'>2`, `r8`.
fn written_span(src: &str, at_byte: usize) -> Option<std::ops::Range<usize>> {
    let span = token_span(src, at_byte)?;
    let tail = src[span.end..].bytes().take_while(|b| b.is_ascii_digit() || *b == b'.').count();
    Some(span.start..span.end + tail)
}

/// Where each note and rest is written, by item number: `[start, end]` in
/// UTF-16 units, or null for one with no token of its own.
pub fn spans(src: &str) -> Result<Value, String> {
    let parsed = parse::parse(src).map_err(|e| e.message)?;
    let bytes = byte_offsets(src);
    let units = utf16_offsets(src);
    let mut out: Vec<(usize, Value)> = Vec::new();
    for staff in &parsed.staves {
        // A spacer the engraver adds to fill a voice out (voices inside a voice) has no number: not an item.
        for ev in staff.events.iter().filter(|e| matches!(e.k, Kind::Note | Kind::Rest) && e.i != usize::MAX) {
            let span = bytes.get(ev.at).and_then(|&at| written_span(src, at)).map(|r| json!([units[r.start], units[r.end]]));
            out.push((ev.i, span.unwrap_or(Value::Null)));
        }
    }
    out.sort_by_key(|x| x.0);
    let mut list = vec![Value::Null; out.last().map_or(0, |x| x.0 + 1)];
    for (i, span) in out {
        list[i] = span;
    }
    Ok(Value::Array(list))
}

/// For each byte offset into `src`, the count of UTF-16 units before it — as
/// a textarea counts — made once: counting from the start for every note
/// made a long score's view quadratic.
fn utf16_offsets(src: &str) -> Vec<usize> {
    let mut out = vec![0; src.len() + 1];
    let mut units = 0;
    for (byte, ch) in src.char_indices() {
        for k in byte..byte + ch.len_utf8() {
            out[k] = units;
        }
        units += ch.len_utf16();
    }
    out[src.len()] = units;
    out
}

/// Engraves `src` and answers it, or the engraver's reason for refusing it.
fn checked(src: String) -> Result<String, String> {
    match eui_score::engrave(&src, 120.0, &Layout::default()) {
        Ok(_) => Ok(src),
        Err(e) => Err(e.message),
    }
}

fn splice(src: &str, span: std::ops::Range<usize>, with: &str) -> String {
    let mut out = String::with_capacity(src.len() + with.len());
    out.push_str(&src[..span.start]);
    out.push_str(with);
    out.push_str(&src[span.end..]);
    out
}

/// What the page needs to draw and to hit-test: the SVG, every item's box
/// and every head's, and what each item is. `selected` and `head` light
/// the selection (−1 for none).
pub fn view(src: &str, width: f64, sp: f64, selected: i64, head: i64) -> Result<Value, String> {
    let mut lit = json!({ "items": {}, "heads": [] });
    if selected >= 0 {
        lit["items"][selected.to_string()] = json!("#b4373a");
        if head >= 0 {
            lit["heads"] = json!([[selected, head, "#e0662a"]]);
        }
    }
    view_lit(src, width, sp, &lit)
}

/// What a view draws of a source, whatever is lit in it: the engraving, its
/// SVG unlit, its items and bars. A redraw of the same source — a note
/// selected, the notes lit one after the other as the score plays — reuses
/// it, and only the lit paths are drawn again.
struct Base {
    key: (String, u64, u64),
    paths: Vec<Path>,
    ranges: Vec<(usize, std::ops::Range<usize>)>,
    heads: Vec<(usize, i64, std::ops::Range<usize>)>,
    /// Each item's heads' diatonic pitches, in the order the source writes them.
    pitches: std::collections::HashMap<usize, Vec<i64>>,
    /// The SVG up to its lit paths, and the JSON after "svg".
    svg_start: String,
    rest_json: String,
}

thread_local! {
    static LAST_VIEW: std::cell::RefCell<Option<std::rc::Rc<Base>>> = const { std::cell::RefCell::new(None) };
}

/// Where each grace note before `ev` is drawn, in the SVG's pixels, so a
/// click can take one (#1129): `[{index, box}]`. The engraver lays them out
/// from the note (`ev.x + g.x`, at their heads' staff positions); the
/// page's origin is read off a head of the note drawn in its own column.
fn grace_boxes(ev: &eui_score::parse::Ev, heads: &[Value], sp: f64) -> Vec<Value> {
    let y_of = |pos: i64| 2.0 - pos as f64 / 2.0;
    let Some((hd, hb)) = ev.heads.iter().filter(|h| h.side == 0).find_map(|h| {
        heads.iter().find(|j| j["d"].as_i64() == Some(h.d)).and_then(|j| {
            let b = j["box"].as_array()?;
            Some((h, [b.first()?.as_f64()?, b.get(1)?.as_f64()?, b.get(2)?.as_f64()?, b.get(3)?.as_f64()?]))
        })
    }) else {
        return Vec::new();
    };
    let ox = hb[0] - ev.x * sp;
    let oy = (hb[1] + hb[3]) / 2.0 - y_of(hd.pos) * sp;
    ev.graces
        .iter()
        .enumerate()
        .filter(|(_, g)| !g.heads.is_empty())
        .map(|(k, g)| {
            let x0 = ox + (ev.x + g.x) * sp;
            let w = g.head_w.unwrap_or(0.8) * sp;
            let lo = g.heads.iter().map(|h| h.pos).min().unwrap_or(0);
            let hi = g.heads.iter().map(|h| h.pos).max().unwrap_or(0);
            let (top, bottom) = (oy + y_of(hi) * sp - 0.4 * sp, oy + y_of(lo) * sp + 0.4 * sp);
            json!({ "index": k, "box": [x0, top, x0 + w, bottom] })
        })
        .collect()
}

fn base(src: &str, width: f64, sp: f64) -> Result<std::rc::Rc<Base>, String> {
    let key = (src.to_string(), width.to_bits(), sp.to_bits());
    if let Some(found) = LAST_VIEW.with(|last| last.borrow().as_ref().filter(|b| b.key == key).cloned()) {
        return Ok(found);
    }
    let eng = eui_score::engrave(src, (width / sp).max(10.0), &Layout::default()).map_err(|e| e.message)?;
    let (paths, ranges, heads, word_ranges, _fret_grids) = eui_score::paths_words(&eng, sp, 0).map_err(|e| e.message)?;
    let parsed = parse::parse(src).map_err(|e| e.message)?;
    let by_item = events_by_item(&parsed);

    let mut glyph_ids: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    let (mut defs, mut body) = (String::new(), String::new());
    let mut right = 0.0_f64;
    let mut boxes: Vec<[f64; 4]> = Vec::with_capacity(paths.len());
    for path in &paths {
        match path {
            Path::Rect(r) => {
                right = right.max(r[0] + r[2]);
                boxes.push([r[0], r[1], r[0] + r[2], r[1] + r[3]]);
                rect(&mut body, r, 0.0, None);
            }
            Path::Fill(cmds) => {
                let (d, x, y, r) = outline(cmds);
                right = right.max(r);
                boxes.push(fill_box(cmds));
                let next = glyph_ids.len();
                let n = *glyph_ids.entry(d.clone()).or_insert_with(|| {
                    let _ = write!(defs, "<path id=\"ed-{next}\" d=\"{d}\"/>");
                    next
                });
                let _ = write!(body, "<use href=\"#ed-{n}\" x=\"");
                px(&mut body, x);
                body.push_str("\" y=\"");
                px(&mut body, y);
                body.push_str("\"/>");
            }
        }
    }
    // The drawing's height is its ink's, not only the system's: a clef
    // reaches below a staff of rests, and was cut.
    let ink_top = boxes.iter().map(|b| b[1]).fold(0.0_f64, f64::min).floor() - 2.0;
    let ink_bottom = boxes.iter().map(|b| b[3]).fold(eng.height * sp, f64::max).ceil() + 2.0;
    let y0 = ink_top.min(0.0);
    let total = ink_bottom - y0;
    let w = (right + 2.0).ceil();
    let (head, label) = crate::describe::svg_head(&parsed, eng.staves.first().map_or(0, Vec::len), "ed");
    // Lit paths are drawn again over the ink, after the body.
    let svg_start = format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 {y0} {w} {total}\" width=\"{w}\" height=\"{total}\" role=\"img\" {label}>{head}<defs>{defs}</defs><g fill=\"currentColor\">{body}</g>"
    );

    let union = |range: &std::ops::Range<usize>, acc: Option<[f64; 4]>| {
        boxes.get(range.clone()).unwrap_or(&[]).iter().fold(acc, |acc, b| {
            Some(match acc {
                None => *b,
                Some(a) => [a[0].min(b[0]), a[1].min(b[1]), a[2].max(b[2]), a[3].max(b[3])],
            })
        })
    };
    let mut item_boxes: BTreeMap<usize, [f64; 4]> = BTreeMap::new();
    for (item, range) in &ranges {
        if let Some(b) = union(range, item_boxes.get(item).copied()) {
            item_boxes.insert(*item, b);
        }
    }
    let bytes = byte_offsets(src);
    let units = utf16_offsets(src);
    // Each item's heads, gathered once.
    let mut heads_of: BTreeMap<usize, Vec<&(usize, i64, std::ops::Range<usize>)>> = BTreeMap::new();
    for h in &heads {
        heads_of.entry(h.0).or_default().push(h);
    }
    // The engraved notes, by item: where their grace notes stand (#1129).
    let mut engraved: BTreeMap<usize, &eui_score::parse::Ev> = BTreeMap::new();
    for bars in &eng.staves {
        for bar in bars {
            for ev in &bar.items {
                if ev.k == Kind::Note && !ev.graces.is_empty() {
                    engraved.entry(ev.i).or_insert(ev);
                }
            }
        }
    }
    let mut items = Vec::new();
    for (item, b) in &item_boxes {
        let Some(ev) = by_item.get(item).copied() else { continue };
        let kind = if ev.k == Kind::Rest { if ev.full { "bar-rest" } else { "rest" } } else { "note" };
        let head_list: Vec<Value> = heads_of
            .get(item)
            .map_or(&[][..], Vec::as_slice)
            .iter()
            .filter_map(|(_, d, range)| {
                let hb = union(range, None)?;
                let index = ev.pitches.iter().position(|p| p.d == *d)?;
                Some(json!({ "index": index, "d": d, "alter": ev.pitches[index].alter, "box": hb }))
            })
            .collect();
        // Where it is written, in UTF-16 units as a textarea counts them.
        let span = bytes.get(ev.at).and_then(|&at| written_span(src, at)).map(|r| [units[r.start], units[r.end]]);
        let graces = engraved.get(item).map_or_else(Vec::new, |e| grace_boxes(e, &head_list, sp));
        items.push(json!({ "item": item, "kind": kind, "box": b, "heads": head_list, "span": span, "graces": graces }));
    }
    // Every bar's box, in the SVG's pixels: from its start to its bar line,
    // as tall as its system — what a drag across the score selects, and
    // where a repeat's edges can be taken and moved.
    let mut bar_boxes = Vec::new();
    for (k, sys) in eng.systems.iter().enumerate() {
        let Some(line) = sys.lines.first() else { continue };
        let Some(staff_bars) = eng.staves.first() else { continue };
        let last = sys.offsets.last().copied().unwrap_or(0.0);
        let (y0, y1) = ((sys.top - 1.0) * sp, (sys.top + last + 5.0) * sp);
        let staves: Vec<f64> = if sys.offsets.is_empty() { vec![sys.top * sp] } else { sys.offsets.iter().map(|o| (sys.top + o) * sp).collect() };
        for b in line.bars.clone() {
            let Some(bar) = staff_bars.get(b) else { continue };
            bar_boxes.push(json!({ "bar": b, "system": k, "box": [bar.x0 * sp, y0, bar.x1 * sp, y1], "staves": staves }));
        }
    }
    // Each word's box, by the item it is written on: "text" (its words over or
    // under it, a chord diagram) or "lyric", and which of them (its index among
    // the item's words, the verse) — what a double click opens (#434).
    let words: Vec<Value> = word_ranges
        .iter()
        .filter_map(|(item, kind, index, range)| {
            let b = union(range, None)?;
            // A text's words as the editor keeps them, to tell a chord diagram, a chord symbol and an expression apart.
            let said = (*kind == "text").then(|| by_item.get(item).and_then(|ev| ev.texts.get(*index)).map(words_json)).flatten();
            Some(json!({ "item": item, "kind": kind, "index": index, "box": b, "words": said }))
        })
        .collect();
    // A text's box is its ink's, as drawn: the same a double click opens.
    let text_boxes: BTreeMap<(usize, usize), [f64; 4]> =
        word_ranges.iter().filter(|w| w.1 == "text").filter_map(|(item, _, index, range)| Some(((*item, *index), union(range, None)?))).collect();
    let signs = signs(&eng, &by_item, &text_boxes, sp);
    let rest = json!({ "width": w, "height": total, "y0": y0, "items": items, "bars": bar_boxes, "words": words, "signs": signs, "editable": not_editable(src).unwrap_or("yes") });
    let rest_json = rest.to_string();
    let pitches = by_item.iter().map(|(i, ev)| (*i, ev.pitches.iter().map(|p| p.d).collect())).collect();
    let made = std::rc::Rc::new(Base { key, paths, ranges, heads, pitches, svg_start, rest_json });
    LAST_VIEW.with(|last| *last.borrow_mut() = Some(made.clone()));
    Ok(made)
}

/// The signs a pointer takes and moves (#1020): each dynamic, hairpin,
/// articulation, fingering, text, slur, phrasing slur and tie, with the note
/// it is written on (`item`), what it is in the editor's words (`on`, as
/// `ev.tweaks` names it: "dynamic", "hairpin", "art:accent", "finger:2",
/// "text:dolce", "slur", "phrase", "tie" — null for one a `\\tweak` cannot
/// be written before), the grob the engraver moves it as (`grob`: two signs
/// of one grob on a note move together), its box in the SVG's pixels, and
/// its handles: a curve's four control points, a wedge's two ends (null for
/// an end on another line), in pixels too. `piece` is which piece of a curve
/// or a hairpin a line break parts.
fn signs(eng: &eui_score::Engraved, by_item: &std::collections::HashMap<usize, &parse::Ev>, text_boxes: &BTreeMap<(usize, usize), [f64; 4]>, sp: f64) -> Vec<Value> {
    use eui_score::cross::CurveKind;
    let mut out = Vec::new();
    // Each hairpin's last piece, to know which piece holds its right end.
    let mut last_piece: BTreeMap<usize, usize> = BTreeMap::new();
    for line in eng.systems.iter().flat_map(|sys| sys.lines.iter()) {
        for d in line.dynamics.iter().filter(|d| d.text.is_none()) {
            let last = last_piece.entry(d.item).or_insert(0);
            *last = (*last).max(d.piece);
        }
    }
    for line in eng.systems.iter().flat_map(|sys| sys.lines.iter()) {
        // A staff drawn smaller or larger is laid out at the usual size: its signs are not where these say.
        if line.hidden || line.scale.is_some() {
            continue;
        }
        let at = |x: f64, y: f64| [x * sp, (line.top + y) * sp];
        let boxed = |b: [f64; 4]| {
            let (a, c) = (at(b[0], b[1]), at(b[2], b[3]));
            [a[0], a[1], c[0], c[1]]
        };
        for d in &line.dynamics {
            let hairpin = d.text.is_none();
            // A wedge's ends are taken; `\cresc`'s words and dashes are moved whole.
            let handles = (hairpin && d.words.is_none()).then(|| {
                let left = (d.piece == 0).then(|| at(d.x0, d.y));
                let right = (last_piece.get(&d.item) == Some(&d.piece)).then(|| at(d.x1, d.y));
                json!([left, right])
            });
            out.push(json!({
                "item": d.item, "on": if hairpin { "hairpin" } else { "dynamic" }, "kind": if hairpin { "hairpin" } else { "dynamic" },
                "grob": if hairpin { "Hairpin" } else { "DynamicText" }, "box": boxed(d.bbox()), "piece": d.piece, "handles": handles,
            }));
        }
        for sc in &line.scripts {
            let ev = by_item.get(&sc.item);
            let (kind, grob, on) = if sc.figure.is_some() {
                // A fingering after its note; a string's number, or one on a chord's head, takes no tweak.
                let finger = ev.and_then(|ev| ev.fingers.get(sc.index));
                let loose = finger.is_some_and(|f| !f.circled && !(f.head.is_some() && ev.is_some_and(|ev| ev.pitches.len() > 1)));
                ("finger", "Fingering", finger.filter(|_| loose).map(|f| format!("finger:{}", f.text)))
            } else {
                ("script", "Script", ev.and_then(|ev| ev.scripts.get(sc.index)).map(|s| format!("art:{}", s.name)))
            };
            out.push(json!({ "item": sc.item, "on": on, "kind": kind, "grob": grob, "box": boxed(sc.bbox()), "piece": 0, "handles": Value::Null }));
        }
        for t in &line.texts {
            let said = by_item.get(&t.item).and_then(|ev| ev.texts.get(t.index)).map(words_json);
            // A chord diagram or a sign alone in its markup is not words a tweak is written before.
            let on = said.as_ref().filter(|w| w["glyph"].is_null()).and_then(|w| w["text"].as_str()).filter(|w| !w.is_empty()).map(|w| format!("text:{w}"));
            out.push(json!({
                "item": t.item, "on": on, "kind": "text", "grob": "TextScript", "index": t.index,
                "box": text_boxes.get(&(t.item, t.index)).copied().unwrap_or_else(|| boxed([t.x0, t.top, t.x1, t.bottom])), "piece": 0, "handles": Value::Null,
            }));
        }
        for c in &line.curve_places {
            let (kind, grob) = match c.kind {
                CurveKind::Tie => ("tie", "Tie"),
                CurveKind::Slur => ("slur", "Slur"),
                CurveKind::Phrase => ("phrase", "PhrasingSlur"),
            };
            // The curve's own box: its middle line, sampled.
            let mut b = [f64::MAX, f64::MAX, f64::MIN, f64::MIN];
            for k in 0..=16 {
                let t = f64::from(k) / 16.0;
                let u = 1.0 - t;
                let w = [u * u * u, 3.0 * u * u * t, 3.0 * u * t * t, t * t * t];
                let (x, y) = (0..4).fold((0.0, 0.0), |(x, y), i| (x + w[i] * c.points[i].0, y + w[i] * c.points[i].1));
                b = [b[0].min(x), b[1].min(y), b[2].max(x), b[3].max(y)];
            }
            let handles: Vec<[f64; 2]> = c.points.iter().map(|p| at(p.0, p.1)).collect();
            out.push(json!({
                "item": c.item, "on": kind, "kind": kind, "grob": grob, "box": boxed(b), "piece": c.piece, "handles": handles, "head": c.head, "up": c.up,
            }));
        }
    }
    out
}

/// [`view`] with any number of items and heads lit: `lit` is
/// `{"items": {"3": "#colour", …}, "heads": [[item, head index, "#colour"], …]}`.
pub fn view_lit(src: &str, width: f64, sp: f64, lit: &Value) -> Result<Value, String> {
    serde_json::from_str(&view_lit_json(src, width, sp, lit)?).map_err(|e| e.to_string())
}

/// [`view_lit`] as the JSON text the page reads: the engraving reused when
/// the source is the last one's, the lit paths drawn anew.
pub fn view_lit_json(src: &str, width: f64, sp: f64, lit: &Value) -> Result<String, String> {
    let base = base(src, width, sp)?;
    // Which paths light, and in which colour: whole items, then single heads.
    let safe = |c: &str| !c.is_empty() && c.len() < 40 && c.chars().all(|ch| ch.is_ascii_alphanumeric() || "#(),.% -".contains(ch));
    let mut colour: BTreeMap<usize, String> = BTreeMap::new();
    if let Some(items) = lit["items"].as_object().filter(|items| !items.is_empty()) {
        for (item, range) in &base.ranges {
            if let Some(c) = items.get(&item.to_string()).and_then(Value::as_str).filter(|c| safe(c)) {
                for k in range.clone() {
                    colour.insert(k, c.to_string());
                }
            }
        }
    }
    for entry in lit["heads"].as_array().map_or(&[][..], Vec::as_slice) {
        let (Some(item), Some(index), Some(c)) = (entry[0].as_u64(), entry[1].as_u64(), entry[2].as_str()) else { continue };
        if !safe(c) {
            continue;
        }
        let Some(want) = base.pitches.get(&(item as usize)).and_then(|p| p.get(index as usize)).copied() else { continue };
        for (i, d, range) in &base.heads {
            if *i as u64 == item && *d == want {
                for k in range.clone() {
                    colour.insert(k, c.to_string());
                }
            }
        }
    }
    let mut over = String::new();
    for (k, c) in &colour {
        match base.paths.get(*k) {
            Some(Path::Rect(r)) => rect(&mut over, r, 0.0, Some(c)),
            Some(Path::Fill(cmds)) => {
                let (d, x, y, _) = outline(cmds);
                let _ = write!(over, "<path fill=\"{c}\" transform=\"translate(");
                px(&mut over, x);
                over.push(' ');
                px(&mut over, y);
                let _ = write!(over, ")\" d=\"{d}\"/>");
            }
            None => {}
        }
    }
    let svg = format!("{}{over}</svg>", base.svg_start);
    let mut out = String::with_capacity(svg.len() + base.rest_json.len() + 16);
    out.push_str("{\"svg\":");
    out.push_str(&serde_json::to_string(&svg).map_err(|e| e.to_string())?);
    out.push(',');
    out.push_str(&base.rest_json[1..]);
    Ok(out)
}

/// The bounding box of an outline's points.
pub(crate) fn fill_box(cmds: &[f64]) -> [f64; 4] {
    let mut b = [f64::MAX, f64::MAX, f64::MIN, f64::MIN];
    let mut i = 0;
    while i < cmds.len() {
        let pairs = match cmds[i] as i64 {
            0 | 1 => 1,
            2 => 2,
            3 => 3,
            _ => 0,
        };
        for p in 0..pairs {
            if let (Some(&x), Some(&y)) = (cmds.get(i + 1 + p * 2), cmds.get(i + 2 + p * 2)) {
                b = [b[0].min(x), b[1].min(y), b[2].max(x), b[3].max(y)];
            }
        }
        i += 1 + pairs * 2;
    }
    b
}

/// One edit, described by the page as JSON; the new source, or why not.
pub fn apply(src: &str, op: &Value) -> Result<String, String> {
    let name = op["op"].as_str().unwrap_or("");
    if name == "absolute" {
        return absolute(src);
    }
    if name == "append-bar" {
        return append_bar(src);
    }
    if let Some(why) = not_editable(src) {
        return Err(match why {
            "relative" => "relative".into(),
            "transposed" => "a source under \\transpose cannot be edited note by note".into(),
            "language" => "a source in another note language cannot be edited note by note".into(),
            _ => "the engraver refuses this source".into(),
        });
    }
    let item = op["item"].as_u64().ok_or("no item")? as usize;
    let head = op["head"].as_i64().unwrap_or(-1);
    let parsed = parse::parse(src).map_err(|e| e.message)?;
    let found = find(&parsed, item).ok_or("no such note")?;
    let bytes = byte_offsets(src);
    let at = *bytes.get(found.ev.at).ok_or("no such note")?;

    match name {
        "move" | "drag" | "letter" | "alter" | "rest" if found.ev.k == Kind::Note => {}
        "letter" if found.ev.k == Kind::Rest && !found.ev.full => {
            // A rest becomes a note of its own length, near the last note.
            let step = op["step"].as_i64().ok_or("no step")?.rem_euclid(7);
            let near = found.previous.unwrap_or_else(|| middle(found.clef));
            let (d, alter) = edit::in_key(found.fifths, nearest_step(step, near));
            if !src[at..].starts_with('r') {
                return Err("only a written rest can become a note".into());
            }
            return checked(splice(src, at..at + 1, &edit::spell(d, alter)));
        }
        _ if found.ev.k == Kind::Rest => return Err("select a note".into()),
        _ => return Err(format!("unknown edit {name}")),
    }

    let it = edit::item(src, item).map_err(|_| "not editable".to_string())?.ok_or("this note has no pitch to edit")?;
    let head = if head >= 0 && (head as usize) < it.heads.len() { Some(head as usize) } else { None };
    let new_heads = match name {
        "move" => {
            let by = op["by"].as_i64().unwrap_or(1);
            let how = match op["how"].as_str().unwrap_or("step") {
                "semitone" => Move::Semitone(by),
                "octave" => Move::Octave(by),
                _ => Move::Step(by),
            };
            match head {
                Some(h) if it.heads.len() > 1 => edit::moved_head(&it, h, how),
                _ => edit::moved(&it, how),
            }
            .ok_or("that is as far as the staff reaches")?
        }
        "drag" => {
            let h = head.unwrap_or(0);
            let from = op["from"].as_array().ok_or("no starting pitch")?;
            let from = (from.first().and_then(Value::as_i64).unwrap_or(0), from.get(1).and_then(Value::as_i64).unwrap_or(0));
            let by = op["by"].as_i64().unwrap_or(0);
            let base = edit::Item { heads: it.heads.clone(), ..it.clone() };
            if op["chromatic"].as_bool().unwrap_or(false) {
                edit::dragged_chromatic(&base, h, from, by)
            } else {
                edit::dragged(&base, h, from.0, by)
            }
            .ok_or("that is as far as the staff reaches")?
        }
        "letter" => {
            let step = op["step"].as_i64().ok_or("no step")?.rem_euclid(7);
            if op["add"].as_bool().unwrap_or(false) {
                // Shift + a letter: that note added above the chord's top.
                let top = it.heads.iter().map(|h| h.0).max().unwrap_or(0);
                let mut d = top - top.rem_euclid(7) + step;
                if d <= top {
                    d += 7;
                }
                let (d, alter) = edit::in_key(it.fifths, d);
                if !edit::fits(it.clef, d, alter) {
                    return Err("that is as far as the staff reaches".into());
                }
                return add_to_chord(src, &it, at, d, alter);
            }
            let h = head.unwrap_or(0);
            let (d, alter) = edit::in_key(it.fifths, nearest_step(step, it.heads[h].0));
            let mut heads = it.heads.clone();
            heads[h] = (d, alter);
            heads.sort_by_key(|x| x.0);
            heads
        }
        "alter" => {
            let alter = op["alter"].as_i64().unwrap_or(0).clamp(-2, 2);
            let mut heads = it.heads.clone();
            for (k, h) in heads.iter_mut().enumerate() {
                if head.is_none_or(|sel| sel == k) {
                    h.1 = alter;
                }
            }
            heads
        }
        "rest" => {
            // A note, or a whole chord, becomes a rest of the same length.
            let span = token_span(src, at).ok_or("no such note")?;
            if head.is_some() && it.heads.len() > 1 {
                return remove_head(src, &it, head.unwrap_or(0));
            }
            return checked(splice(src, span, "r"));
        }
        _ => unreachable!(),
    };
    checked(edit::rewrite(src, &it, &new_heads))
}

/// `(d, alter)` added to the note or chord `it`, which starts at `at`.
fn add_to_chord(src: &str, it: &edit::Item, at: usize, d: i64, alter: i64) -> Result<String, String> {
    let pitch = edit::spell(d, alter);
    if src[at..].starts_with('<') {
        let close = at + src[at..].find('>').ok_or("an unclosed chord")?;
        return checked(splice(src, close..close, &format!(" {pitch}")));
    }
    let span = it.spans.first().ok_or("no pitch")?.clone();
    let old = &src[span.clone()];
    checked(splice(src, span.clone(), &format!("<{old} {pitch}>")))
}

/// Head `head` taken out of a chord.
fn remove_head(src: &str, it: &edit::Item, head: usize) -> Result<String, String> {
    let span = it.spans.get(head).ok_or("no such head")?.clone();
    // The pitch and the space before it.
    let mut start = span.start;
    while start > 0 && src.as_bytes()[start - 1] == b' ' {
        start -= 1;
    }
    checked(splice(src, start..span.end, ""))
}

/// A bar of rests added after the last note or rest of every staff, in the
/// metre in force there: the room A–G then writes into.
fn append_bar(src: &str) -> Result<String, String> {
    let parsed = parse::parse(src).map_err(|e| e.message)?;
    let bytes = byte_offsets(src);
    let mut inserts: Vec<(usize, String)> = Vec::new();
    for staff in &parsed.staves {
        let mut time = (4, 4);
        let mut last: Option<&parse::Ev> = None;
        for ev in &staff.events {
            match ev.k {
                Kind::Time => time = ev.time,
                Kind::Note | Kind::Rest => last = Some(ev),
                _ => {}
            }
        }
        let Some(ev) = last else { continue };
        let at = *bytes.get(ev.at).ok_or("no such note")?;
        // The end of its word: the note (a chord to its `>`), its duration
        // and what is written on it.
        let word = token_span(src, at).map_or(at, |span| span.end);
        let end = word + src[word..].find(|c: char| c.is_whitespace() || c == '}').unwrap_or(src.len() - word);
        let (num, den) = time;
        let mut bar = format!(" r{den}");
        for _ in 1..num {
            bar.push_str(" r");
        }
        inserts.push((end, bar));
    }
    if inserts.is_empty() {
        return Err("no staff to add a bar to".into());
    }
    inserts.sort_by_key(|(at, _)| std::cmp::Reverse(*at));
    let mut out = src.to_string();
    for (at, text) in inserts {
        out.insert_str(at, &text);
    }
    checked(out)
}

/// `\relative` and `\fixed` written out: every pitch spelled absolute, the
/// command and its reference pitch taken away — what `eui_score::edit`
/// needs. The notes drawn are the same, or nothing is changed.
fn absolute(src: &str) -> Result<String, String> {
    if not_editable(src) != Some("relative") {
        return Ok(src.to_string());
    }
    let parsed = parse::parse(src).map_err(|e| e.message)?;
    let bytes = byte_offsets(src);
    // Every pitch, where it is written and what it is.
    let mut edits: Vec<(std::ops::Range<usize>, String)> = Vec::new();
    let mut before: Vec<(i64, i64)> = Vec::new();
    for staff in &parsed.staves {
        for ev in &staff.events {
            if ev.k != Kind::Note || ev.pitch_at.len() != ev.pitches.len() {
                continue;
            }
            for (at, p) in ev.pitch_at.iter().zip(&ev.pitches) {
                let start = *bytes.get(*at).ok_or("a pitch out of place")?;
                edits.push((start..start + pitch_len(&src[start..]), edit::spell(p.d, p.alter)));
                before.push((p.d, p.alter));
            }
        }
    }
    // `\relative c'` and `\fixed c'`, outside comments and strings.
    let b = src.as_bytes();
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'%' => {
                while i < b.len() && b[i] != b'\n' {
                    i += 1;
                }
            }
            b'"' => {
                i += 1;
                while i < b.len() && b[i] != b'"' {
                    i += 1;
                }
                i += 1;
            }
            b'\\' => {
                let word: String = src[i + 1..].chars().take_while(char::is_ascii_alphabetic).collect();
                let mut end = i + 1 + word.len();
                if word == "relative" || word == "fixed" {
                    let mut j = end;
                    while j < b.len() && b[j].is_ascii_whitespace() {
                        j += 1;
                    }
                    let len = pitch_len(&src[j..]);
                    if len > 0 {
                        end = j + len;
                    }
                    while end < b.len() && b[end] == b' ' {
                        end += 1;
                    }
                    edits.push((i..end, String::new()));
                }
                i = end.max(i + 1);
            }
            _ => i += 1,
        }
    }
    edits.sort_by_key(|(r, _)| std::cmp::Reverse(r.start));
    let mut out = src.to_string();
    for (range, with) in edits {
        out.replace_range(range, &with);
    }
    // The same notes, or nothing.
    let reparsed = parse::parse(&out).map_err(|_| "could not write this source in absolute pitches".to_string())?;
    let after: Vec<(i64, i64)> = reparsed
        .staves
        .iter()
        .flat_map(|s| s.events.iter())
        .filter(|ev| ev.k == Kind::Note && ev.pitch_at.len() == ev.pitches.len())
        .flat_map(|ev| ev.pitches.iter().map(|p| (p.d, p.alter)))
        .collect();
    if after != before {
        return Err("could not write this source in absolute pitches".into());
    }
    checked(out)
}

/// The source from character `at`, after the command `word` written there
/// and the blanks after it; `None` when `word` is not what is written there.
fn after_command<'a>(src: &'a str, bytes: &[usize], at: usize, word: &str) -> Option<&'a str> {
    let rest = src.get(*bytes.get(at)?..)?.strip_prefix('\\')?.strip_prefix(word)?;
    if rest.starts_with(|c: char| c.is_ascii_alphabetic()) {
        return None;
    }
    Some(rest.trim_start())
}

/// `\\key d \\dorian`'s mode, written at character `at` — "major" when it
/// cannot be read there (the parse keeps the key as fifths alone).
fn key_mode(src: &str, bytes: &[usize], at: usize) -> String {
    let Some(rest) = after_command(src, bytes, at, "key") else { return "major".into() };
    let rest = rest[pitch_len(rest)..].trim_start();
    let mode: String = rest.strip_prefix('\\').unwrap_or("").chars().take_while(char::is_ascii_alphabetic).collect();
    if mode.is_empty() {
        "major".into()
    } else {
        mode
    }
}

/// `\\repeat volta 3`'s count, written at character `at`.
fn repeat_times(src: &str, bytes: &[usize], at: usize) -> Option<i64> {
    let rest = after_command(src, bytes, at, "repeat")?.strip_prefix("volta")?.trim_start();
    rest.chars().take_while(char::is_ascii_digit).collect::<String>().parse().ok()
}

/// Words as the editor keeps them: `text` (a `\\markup`'s words joined),
/// `italic` when every word is, and `glyph`, the sign it is when it is one.
fn words_json(w: &parse::Words) -> Value {
    if w.runs.is_empty() {
        return json!({ "text": w.text, "italic": false, "bold": false, "glyph": Value::Null });
    }
    let mut text = String::new();
    for r in w.runs.iter().filter(|r| !r.glyph) {
        if r.gap && !text.is_empty() {
            text.push(' ');
        }
        text.push_str(&r.text);
    }
    let words: Vec<_> = w.runs.iter().filter(|r| !r.glyph).collect();
    let italic = !words.is_empty() && words.iter().all(|r| r.weight == eui_score::glyphs::Weight::Italic);
    let bold = !words.is_empty() && words.iter().all(|r| r.weight == eui_score::glyphs::Weight::Bold);
    let glyph = w.runs.iter().find(|r| r.glyph).map(|r| r.text.clone());
    json!({ "text": text, "italic": italic, "bold": bold, "glyph": glyph })
}

/// The piece as the editor's model reads it: the header, the staff groups,
/// and every staff's events with what the editor keeps of each — and, per
/// event, what it uses that the model does not keep (`unsupported`), so the
/// page can say so instead of losing it.
pub fn score(src: &str) -> Result<Value, String> {
    let parsed = parse::parse(src).map_err(|e| e.message)?;
    let bytes = byte_offsets(src);
    let header: serde_json::Map<String, Value> = parsed.header.iter().map(|(k, v)| (k.clone(), Value::String(v.clone()))).collect();
    let groups: Vec<Value> = parsed
        .groups
        .iter()
        .map(|g| json!({ "kind": format!("{:?}", g.kind), "first": g.first, "last": g.last, "depth": g.depth, "name": g.name, "short": g.short }))
        .collect();
    let mut staves = Vec::new();
    for staff in &parsed.staves {
        let mut events = Vec::new();
        for ev in &staff.events {
            let mut unsupported: Vec<&str> = Vec::new();
            match ev.k {
                Kind::CadenzaOn | Kind::CadenzaOff => unsupported.push("a cadenza"),
                _ => {}
            }
            // Engraved and played (#1029); the model's values stop at the whole
            // note, and its tuplets two deep.
            if (matches!(ev.k, Kind::Note | Kind::Rest) && ev.base == parse::BREVE) || ev.graces.iter().chain(&ev.after_graces).any(|g| g.base == parse::BREVE) {
                unsupported.push("breves");
            }
            if ev.tuplet_outmost.is_some() {
                unsupported.push("three tuplets one inside another");
            }
            // Engraved and played as written; the score tools write none of them.
            if ev.cue {
                unsupported.push("cue notes");
            } else if ev.size != 0 {
                unsupported.push("notes set smaller");
            }
            // A chord diagram (`\\fret-diagram`) is kept alone in its markup, not among words.
            if ev.texts.iter().any(|w| w.runs.len() > 1 && w.runs.iter().any(|r| r.text.starts_with(eui_score::frets::FRET))) {
                unsupported.push("a chord diagram among words");
            }
            // Grace notes the editor keeps are plain notes of one kind, with
            // their fingerings, the last one tied to its note if it is
            // (`\grace { bes,16 f~ } f2.`, Träumerei's bass: #1102); a drum's
            // (a flam) or one carrying more is not kept.
            let grace_kind = ev.graces.first().and_then(|g| g.grace);
            let last = ev.graces.len().saturating_sub(1);
            if ev.graces.iter().enumerate().any(|(k, g)| g.grace != grace_kind || !g.drums.is_empty() || (g.tie && k != last) || !g.scripts.is_empty() || g.phrase_on || g.phrase_off || g.tremolo > 0 || g.dots > 2) {
                unsupported.push("grace notes");
            }
            // `\afterGrace`'s notes, kept as the grace notes before a note are.
            if ev.after_graces.iter().any(|g| !g.drums.is_empty() || g.tie || !g.scripts.is_empty() || g.phrase_on || g.phrase_off || g.tremolo > 0 || g.dots > 2) {
                unsupported.push("grace notes after a note");
            }
            if ev.percent.is_some() {
                unsupported.push("percent repeats");
            }
            let tempo = ev.tempo.as_ref().map(|t| json!({ "text": t.text, "base": t.base, "bpm": t.bpm }));
            // A mark over the bar line: its words or its sign (segno, coda),
            // and whether its words are italic — a D.S. or a Fine is.
            let mark = (ev.k == Kind::Mark).then(|| ev.texts.first().map(words_json)).flatten();
            // The pedal's own signs are the pedal, not words.
            let texts: Vec<Value> = ev
                .texts
                .iter()
                .filter(|w| w.pedal == 0 && !w.runs.iter().any(|r| r.glyph && r.text.starts_with("keyboardPedal")))
                .map(|w| {
                    let shown = words_json(w);
                    // Words in more than one face, raised or sized, or a sign among them: more than
                    // "upright, italic or bold" says (#1039). The page keeps their markup as written.
                    let first = w.runs.first().map(|r| r.weight);
                    let rich = w.runs.iter().any(|r| r.glyph || r.sup || r.sub || r.stack || (r.size - 1.0).abs() > 1e-9 || Some(r.weight) != first);
                    json!([shown["text"], w.dir, shown["italic"], shown["bold"], rich])
                })
                .collect();
            let chord_name: String = ev.chord_name.iter().map(|r| r.text.as_str()).collect();
            let mut event = json!({
                "k": format!("{:?}", ev.k),
                // A \break's kind: true for \pageBreak.
                "page": ev.page,
                "i": ev.i,
                "ticks": model_ticks(ev.ticks),
                "base": ev.base,
                "dots": ev.dots,
                "full": ev.full,
                "count": ev.count,
                "pitches": ev.pitches.iter().map(|p| [p.d, p.alter]).collect::<Vec<_>>(),
                // A drum note's strokes, each where it is drawn and the General MIDI key it plays.
                "drums": ev.drums.iter().map(|d| [d.d, d.key]).collect::<Vec<_>>(),
                "tie": ev.tie,
                "slur_on": ev.slur_on,
                // `^(` 1, `_(` -1, `(` 0: the side a slur is written to (#467).
                "slur_dir": ev.slur_dir,
                "slur_off": ev.slur_off,
                "scripts": ev.scripts.iter().map(|s| json!([s.name, s.dir])).collect::<Vec<_>>(),
                "texts": texts,
                "mark": mark,
                "pedal_on": ev.pedal_on,
                "pedal_off": ev.pedal_off,
                "dynamic": ev.dynamic,
                "hairpin": ev.hairpin.map(|c| c.to_string()),
                "hairpin_end": ev.hairpin_end,
                "tuplet": ev.tuplet.as_ref().map(|t| json!([t.id, t.n, t.d])),
                // The tuplet around that one, when they nest.
                "tuplet_outer": ev.tuplet_outer.as_ref().map(|t| json!([t.id, t.n, t.d])),
                "chord_name": chord_name,
                "clef": [format!("{:?}", ev.clef.sign), ev.clef.line, ev.clef.octave],
                "fifths": ev.fifths,
                "time": [ev.time.0, ev.time.1],
                "time_parts": ev.time_parts,
                // The staff a note is drawn on after \\change Staff, by its name.
                "cross": ev.cross,
                "tempo": tempo,
                "bar": ev.v,
                // Its grace notes, each `[pitches, value, dots, fingers]` (fingers as on a note), and their kind.
                "graces": ev.graces.iter().map(|g| json!([g.pitches.iter().map(|p| [p.d, p.alter]).collect::<Vec<_>>(), g.base, g.dots, g.fingers.iter().map(|f| json!([f.text, f.dir, f.head, f.circled])).collect::<Vec<_>>(), g.tie])).collect::<Vec<_>>(),
                "grace": grace_kind.map(|k| match k {
                    GraceKind::Acciaccatura => "acciaccatura",
                    GraceKind::Appoggiatura => "appoggiatura",
                    GraceKind::Slashed => "slashedGrace",
                    GraceKind::Plain => "grace",
                }),
                // `\afterGrace`'s notes, the same way, and where they start in the note (3/4 unless written).
                "after_graces": ev.after_graces.iter().map(|g| json!([g.pitches.iter().map(|p| [p.d, p.alter]).collect::<Vec<_>>(), g.base, g.dots, g.fingers.iter().map(|f| json!([f.text, f.dir, f.head, f.circled])).collect::<Vec<_>>()])).collect::<Vec<_>>(),
                "after_at": ev.after_at,
                "arpeggio": ev.arpeggio,
                "gliss": ev.gliss,
                "tremolo": ev.tremolo,
                "unsupported": unsupported,
            });
            // `\\crossStaff { … }`: its stem joins the note's on the staff beside it.
            event["span_stem"] = json!(ev.span_stem);
            // How its arpeggio is drawn (#1039): "Wave", "Bracket", "Paren", "ArrowUp", "ArrowDown".
            event["arp_style"] = json!(format!("{:?}", ev.arp_style));
            // The other pedals with it, `[controller, pressed]`: 66 the sostenuto, 67 the soft pedal.
            event["pedals"] = json!(ev.pedals.iter().map(|(pedal, on)| json!([pedal, on])).collect::<Vec<_>>());
            // One of the two notes of `\repeat tremolo 4 { c16 e }`: the beams between them
            // (2 for sixteenths) and whether it is the first; its value is half the tremolo's.
            event["trem_beams"] = json!(ev.trem_beams);
            event["trem_first"] = json!(ev.trem_first);
            // `s`: a rest that takes its time and is not drawn.
            event["spacer"] = json!(ev.spacer);
            // A beam written by hand, `c8[ d e f]`.
            event["beam_on"] = json!(ev.beam_on);
            event["beam_off"] = json!(ev.beam_off);
            // `\\ottava #n`: on its own event, the octaves the notes after it are drawn
            // away from where they sound (they sound as written in the text).
            event["ottava"] = json!((ev.k == Kind::Ottava).then_some(ev.ottava));
            // Fingerings and string numbers, each `[text, dir, head, circled]`: `dir`
            // -1 above (^), 1 below (_), 0 the engraver's choice (-); `head`, in a
            // chord, the diatonic number of the note it is written on; `circled`, a
            // string's number (`\\3`).
            event["fingers"] = json!(ev.fingers.iter().map(|f| json!([f.text, f.dir, f.head, f.circled])).collect::<Vec<_>>());
            // `\\(` and `\\)`: a phrasing slur starts, ends.
            event["phrase_on"] = json!(ev.phrase_on);
            event["phrase_dir"] = json!(ev.phrase_dir);
            event["phrase_off"] = json!(ev.phrase_off);
            // In `<< { … } \\ { … } >>`, the voice a note or rest is: 1 and 3
            // stems up, 2 and 4 down (`\voiceOne` … `\voiceFour`); null outside.
            event["voice"] = json!(ev.voice);
            // What the parse keeps as fifths alone: the key's mode, and a repeat's count.
            event["mode"] = json!((ev.k == Kind::Key).then(|| key_mode(src, &bytes, ev.at)));
            event["times"] = json!((ev.k == Kind::RepeatStart).then(|| repeat_times(src, &bytes, ev.at)).flatten());
            // `cis!` and `cis?`: the diatonic numbers of the pitches whose
            // accidental is printed whatever the key says, and in parentheses.
            event["forced"] = json!(ev.forced);
            event["cautionary"] = json!(ev.cautionary);
            // `\\harmonic`: the diatonic numbers of the heads drawn as diamonds.
            event["harmonics"] = json!(ev.harmonics);
            // `\stemUp` (1), `\stemDown` (-1) in force, and `\autoBeamOff`.
            event["stem"] = json!(ev.stem_dir);
            event["no_autobeam"] = json!(ev.no_autobeam);
            // `\breathe` ("breathMarkComma") or `\caesura` after it.
            event["breath"] = json!(ev.breath);
            event["lv"] = json!(ev.lv);
            event["repeat_tie"] = json!(ev.repeat_tie);
            // `\cresc`, `\dim`, `\decresc`: the hairpin it starts, as words.
            event["hairpin_text"] = json!(ev.hairpin_text);
            // A `\\chordmode` chord as it is written, `bes2:maj7/d`: what its name
            // (`chord_name`, as ChordNames prints it) does not say back.
            event["chord_text"] = json!((!ev.chord_name.is_empty())
                .then(|| bytes.get(ev.at).and_then(|&at| src.get(at..)).map(|rest| rest.split(|c: char| c.is_whitespace() || "|}>~".contains(c)).next().unwrap_or("").to_string()))
                .flatten());
            // A `\\figuremode` figure as it is written, `<6 4>4`, `<7+>`: on a FiguredBass line's notes.
            event["figure_text"] = json!((staff.kind == parse::StaffKind::Figures && matches!(ev.k, Kind::Note | Kind::Rest))
                .then(|| bytes.get(ev.at).and_then(|&at| src.get(at..)).filter(|rest| rest.starts_with('<')).and_then(|rest| rest.find('>').map(|end| rest[..=end].to_string())))
                .flatten());
            // `\startTextSpan`, with the words before its line (empty: none), and `\stopTextSpan`.
            event["span_start"] = json!(ev.span_start.as_ref().map(|runs| runs.iter().filter(|r| !r.glyph).map(|r| r.text.as_str()).collect::<Vec<_>>().join(" ")));
            event["span_stop"] = json!(ev.span_stop);
            // `\scaleDurations n/d`: the ratio its length is scaled by (its ticks are the scaled length), or null.
            event["scale"] = json!(ev.scale.map(|(n, d)| [n, d]));
            events.push(event);
        }
        let words = |syl: &[parse::Syllable]| syl.iter().map(|s| json!({ "text": s.text, "hyphen": s.hyphen, "extend": s.extend, "markup": !s.runs.is_empty() })).collect::<Vec<_>>();
        let lyrics = staff.lyrics.as_deref().map(words);
        // The verses after the first.
        let verses: Vec<_> = staff.verses.iter().map(|v| words(v)).collect();
        staves.push(json!({
            "kind": format!("{:?}", staff.kind),
            "name": staff.props.instrument_name,
            "short": staff.props.short_instrument_name,
            "instrument": staff.props.midi_instrument,
            "lyrics": lyrics,
            "verses": verses,
            "lyrics_voice": staff.lyrics_voice,
            // Its name, `\\new Staff = "down"`: what `\\change Staff` names (`cross`).
            "id": staff.name,
            // Its voices' names, `\\new Voice = "alto"`, each `[name, voice]`: what `\\lyricsto` names.
            "voices": staff.voices.iter().map(|(name, v)| json!([name, v])).collect::<Vec<_>>(),
            "events": events,
        }));
    }
    // The page it asks for: \paper's size and margins (mm), the staff size (pt).
    let p = &parsed.paper;
    let paper = json!({ "size": p.size, "staff_size": p.staff_size, "left": p.left, "right": p.right, "top": p.top, "bottom": p.bottom, "indent": p.indent, "even_pages": p.even_pages, "polymeter": p.polymeter });
    // What the source says that the engraver reads and passes over (`\\override`, …).
    let warnings: Vec<&str> = parsed.warnings.iter().map(|w| w.message.as_str()).collect();
    Ok(json!({ "header": header, "paper": paper, "groups": groups, "staves": staves, "warnings": warnings }))
}
