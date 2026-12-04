\header { title = "Ballad" }
% An original slow ballad for the audio bench (#1244): quarter at 84, its
% piano in eighths and its drums in half time, the kind of song whose eighth
% is taken for the beat. Its drums come in at bar 5.
<<
  \new Staff \with { instrumentName = "Voice" midiInstrument = "trumpet" } { \key e \minor \time 4/4 \tempo 4 = 84 r4 g'8 a' b'4 b'8 a' | g'4 e'8 g' g'2 | r4 d'8 e' g'4 a'8 b' | a'2. r4 | r4 b'8 c'' d''4 c''8 b' | c''4 a'8 b' c''2 | r4 e''8 d'' c''4 b'8 a' | b'2. r4 | e''4. d''8 b'4 g'8 a' | g'4 e' e'2 | d'8 e' g' a' b'4 d'' | a'1 | c''4 b'8 a' e''4 d''8 c'' | b'4 a'8 g' e'2 | fis'4 g'8 a' dis'4 fis' | e'1 }
  \new Staff \with { instrumentName = "Strings" midiInstrument = "string ensemble 1" } { \key e \minor \time 4/4 <g b e'>1 | <g c' e'>1 | <g b d'>1 | <fis a d'>1 | <g b e'>1 | <a c' e'>1 | <g c' e'>1 | <fis a dis'>1 | <g b e'>1 | <g c' e'>1 | <g b d'>1 | <fis a d'>1 | <a c' e'>1 | <g c' e'>1 | <fis a dis'>1 | <g b e'>1 }
  \new Staff \with { instrumentName = "Piano" midiInstrument = "acoustic grand" } { \clef bass \key e \minor \time 4/4 e8 b e' g' b e' g' e' | c8 g c' e' g c' e' c' | g,8 d g b d g b g | d8 a d' fis' a d' fis' d' | e8 b e' g' b e' g' e' | a,8 e a c' e a c' a | c8 g c' e' g c' e' c' | b,8 fis a dis' fis a dis' a | e8 b e' g' b e' g' e' | c8 g c' e' g c' e' c' | g,8 d g b d g b g | d8 a d' fis' a d' fis' d' | a,8 e a c' e a c' a | c8 g c' e' g c' e' c' | b,8 fis a dis' fis a dis' a | e,1 }
  \new Staff \with { instrumentName = "Bass" midiInstrument = "electric bass (finger)" } { \clef bass \key e \minor \time 4/4 e,1 | c,1 | g,,1 | d,1 | e,1 | a,,1 | c,1 | b,,1 | e,1 | c,1 | g,,1 | d,1 | a,,1 | c,1 | b,,1 | e,1 }
  \new DrumStaff \drummode { R1*4 << { \repeat unfold 11 { hh8 hh hh hh hh hh hh hh } cymc1 } \\ { \repeat unfold 11 { bd4. bd8 sn2 } bd1 } >> }
>>
