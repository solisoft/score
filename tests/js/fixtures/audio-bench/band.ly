\header { title = "Band" }
<<
  \new Staff \with { instrumentName = "Sax" midiInstrument = "tenor sax" } { \key f \major \time 4/4 \tempo 4 = 104 c''4 d''8 f'' a''4 g'' | f''2 d''4 c'' | bes'4 c''8 d'' f''4 e'' | f''1 | a''4 g''8 f'' d''4 f'' | g''2 e''4 c'' | d''8 e'' f'' g'' a''4 g'' | f''1 }
  \new Staff \with { instrumentName = "Piano" midiInstrument = "acoustic grand" } { \key f \major <a c' f'>2 <a c' f'> | <bes d' f'> <bes d' f'> | <g bes d'> <g bes e'> | <a c' f'>1 | <a d' f'>2 <a d' f'> | <g c' e'> <g c' e'> | <bes d' f'> <bes c' e'> | <a c' f'>1 }
  \new Staff \with { instrumentName = "Bass" midiInstrument = "electric bass (finger)" } { \clef bass \key f \major f,4 f, c, c, | bes,, bes,, d, f, | g, g, c, c, | f, c, f, r | d, d, a,, d, | c, c, g,, c, | bes,, bes,, c, c, | f,1 }
  \new DrumStaff \drummode { << { \repeat unfold 7 { hh8 hh <hh sn> hh hh hh <hh sn> hh } sn16 sn sn sn tomh8 tomfh <cymc sn>2 } \\ { \repeat unfold 7 { bd4 r bd8 bd r4 } bd4 bd bd2 } >> }
>>
