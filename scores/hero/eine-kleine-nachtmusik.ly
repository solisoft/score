\version "2.24.0"
\header {
  title = "Eine kleine Nachtmusik"
  subtitle = "Serenade No. 13 in G major, K. 525 — I. Allegro (Exposition)"
  composer = "Wolfgang Amadeus Mozart"
  copyright = "Public Domain (Mutopia 900)"
}

\new StaffGroup <<
  \new Staff \with { instrumentName = "Violino I" shortInstrumentName = "Vl. I" midiInstrument = "violin" } \relative g'' {
    \clef treble \key g \major \time 4/4 \tempo "Allegro" 4 = 140
    \repeat volta 2 {
      <g b, d,>4\f r8 d g4 r8 d |
      g d g b d4 r |
      c4 r8 a c4 r8 a |
      c a fis a d,4 r |
      <g b, d,>8 r g4. b8( a) g-. |
      g8\trill( fis) fis4. a8( c) fis,-. |
      a( g) g4. b8( a) g-. |
      g\trill( fis) fis4. a8( c) fis,-. |
      g-. g-. \appoggiatura g16 fis8( e16 fis) g8-. g-. \appoggiatura b16 a8( g16 a) |
      b8-. b-. \appoggiatura d16 c8( b16 c) d4 r |
      d,2\p( e) |
      \acciaccatura d8 c4 c \acciaccatura c8 b4 b |
      \acciaccatura b8 a4 a g8( fis) e-. fis-. |
      g8 r a r b r r4 |
      d2( e) |
      d8( c) c-. c-. c( b) b-. b-. |
      b( a) a-. a-. g( fis e fis) |
      <g g,>2~\sf <g g,>8 g16\p\trill( fis32 g a8 fis) |
      b2~\sf b8 b16\p\trill( a32 b c8 a) |
      d16\< d d d d d d d e e e e fis fis fis fis |
      g g g g a a a a b b b b cis cis cis cis\! |
      d4.\f a8 cis8.( a16) cis8.( a16) |
      d4.( a8) cis8.( a16) cis8.( a16) |
      d8 <d fis,>4 <d fis,> <d fis,> <d fis,>8~ |
      <d e,>8 <d e,>4 <d e,> <d e,> <d e,>8 |
      <cis e,>8 a d a cis a d a |
      cis a, a a a4 r |
      a'4.\p( \tuplet 3/2 { g16 fis e } d8) r b' r |
      g r e r a r r4 |
      fis4.( \tuplet 3/2 { e16 d cis } b8) r g' r |
      fis2( e4) r |
      r8 a-. a-. a-. a-. a-. a-. a-. |
      a-. a-. a-. a-. a-. a-. b-. cis-. |
      cis( d) r b b( a) r cis, |
      d4 r8 a'-. d( cis b a) |
      b8\trill( a) r a-. a-. a-. a-. a-. |
      b\trill( a) r a d( cis b a) |
      b\trill( a) r a-. a-. a-. a-. a-. |
      b\trill( a) r4 <b b,>4.\f \tuplet 3/2 { a16( g fis } |
      g4) r <a a,>4. \tuplet 3/2 { g16( fis e } |
      fis4) r b8( cis16 d cis8) b-. |
      b( a) fis-. a-. a( g) fis-. e-. |
      d4 r8 a'\p d( cis b a) |
      b8\trill( a) r a-. a-. a-. a-. a-. |
      b\trill( a) r a d( cis b a) |
      b\trill( a) r a-. a-. a-. a-. a-. |
      b\trill( a) r4 <b b,>4.\f \tuplet 3/2 { a16( g fis } |
      g4) r <a a,>4. \tuplet 3/2 { g16( fis e } |
      fis4) r b8( cis16 d cis8) b-. |
      b( a) fis-. a-. a( g) fis-. e-. |
      d a b cis d-. d-. e\trill( d16 e |
      fis8) cis d e fis fis g\trill( fis16 g |
      a8) a ais\trill( gis16 ais b4) r |
      b,4.\p( e8) d( cis b a) |
      d r fis r d r r4 |
    }
  }
  \new Staff \with { instrumentName = "Violino II" shortInstrumentName = "Vl. II" midiInstrument = "violin" } \relative g'' {
    \clef treble \key g \major \time 4/4
    \repeat volta 2 {
      <g b, d,>4\f r8 d g4 r8 d |
      g d g b d4 r |
      c4 r8 a c4 r8 a |
      c a fis a d,4 r |
      <d, b>16 <d b> <d b> <d b> <d b> <d b> <d b> <d b> <d b> <d b> <d b> <d b> <d b> <d b> <d b> <d b> |
      <d c> <d c> <d c> <d c> <d c> <d c> <d c> <d c> <d c> <d c> <d c> <d c> <d c> <d c> <d c> <d c> |
      <d b> <d b> <d b> <d b> <d b> <d b> <d b> <d b> <d b> <d b> <d b> <d b> <d b> <d b> <d b> <d b> |
      <d c> <d c> <d c> <d c> <d c> <d c> <d c> <d c> <d c> <d c> <d c> <d c> <d c> <d c> <d c> <d c> |
      <d b>4 c'8 c d d c( b16 a) |
      g8 g fis fis g4 r |
      b2\p( c) |
      \acciaccatura b8 a4 a \acciaccatura a8 g4 g |
      e4 e c a |
      d8 r fis r g r r4 |
      b2( c) |
      b8( a) a-. a-. a( g) g-. g-. |
      e4 e8 e c4 c8 c |
      b2~\sf b8 b16\p\trill( a32 b c8 a) |
      g'2~\sf g8 g16\p\trill( fis32 g a8 fis) |
      b16\< b b b b b b b c c c c c c c c |
      b b b b d d d d d d d d g g g g\! |
      fis16\f fis fis fis fis fis fis fis g g g g g g g g |
      fis fis fis fis fis fis fis fis g g g g g g g g |
      <fis d>8 <fis d>4 <fis d> <fis d> <fis d>8~( |
      <e d>) <e d>4 <e d> <e d> <e d>8 |
      <e cis>16 <e cis> <e cis> <e cis> <fis d> <fis d> <fis d> <fis d> <e cis> <e cis> <e cis> <e cis> <fis d> <fis d> <fis d> <fis d> |
      <e cis>8 a, a a a4 r |
      a4.\p( \tuplet 3/2 { g16 fis e } d8) r b' r |
      g r e r a r r4 |
      fis4.( \tuplet 3/2 { e16 d cis } b8) r g' r |
      fis2( e4) r |
      a4.( \tuplet 3/2 { g16 fis e } d8) r b' r |
      g r e r a r g r |
      g( fis) r g' g( fis) r g, |
      fis fis g g a a fis fis |
      e e fis fis g g e e |
      fis fis g g a a fis fis |
      e e fis fis g g e e |
      fis4 r <fis' b,>2\f( |
      e4) r <e a,>2( |
      d8) fis-. g-. a-. g( a16 b a8) g-. |
      g( fis) d-. fis-. fis( e) d-. cis-. |
      d fis,\p g g a a fis fis |
      e e fis fis g g e e |
      fis fis g g a a fis fis |
      e e fis fis g g e e |
      fis4 r <fis' b,>2\f( |
      e4) r <e a,>2( |
      d8) fis-. g-. a-. g( a16 b a8) g-. |
      g( fis) d-. fis-. fis( e) d-. cis-. |
      d a b cis d-. d-. e\trill( d16 e |
      fis8) cis d e fis fis g\trill( fis16 g |
      a8) a ais\trill( gis16 ais b4) r |
      g,1\p( |
      fis8) r a r fis r r4 |
    }
  }
  \new Staff \with { instrumentName = "Viola" shortInstrumentName = "Va." midiInstrument = "viola" } \relative g' {
    \clef alto \key g \major \time 4/4
    \repeat volta 2 {
      g4\f r8 d g4 r8 d |
      g d g b d4 r |
      c4 r8 a c4 r8 a |
      c a fis a d,4 r |
      g8 g g g g g g g |
      a a a a a( c) fis,( a) |
      g g g g g g g g |
      a a a a a( c) fis,( a) |
      d,16 d d d d d d d d d d d d d d d |
      d d d d d d d d d4 r |
      R1 |
      fis,2\p( g) |
      c4 c a d, |
      d8 r d' r d4 r |
      R1 |
      fis2( g) |
      c,4 c8 c a4 a8 a |
      g\sf g g g g\p g g g |
      g\sf g g g g\p g g g |
      g g' g g\< g g a a |
      g g fis fis g g e e\! |
      <a d,>16\f <a d,> <a d,> <a d,> <a d,> <a d,> <a d,> <a d,> <a e> <a e> <a e> <a e> <a e> <a e> <a e> <a e> |
      <a d,> <a d,> <a d,> <a d,> <a d,> <a d,> <a d,> <a d,> <a e> <a e> <a e> <a e> <a e> <a e> <a e> <a e> |
      fis8 g a g fis g a fis |
      b a g a b a gis b |
      a a a a a a a a |
      a a, a a a4 r |
      r2 r4 fis'8\p r |
      b, r g' r e r cis r |
      r4 e( d8) r e r |
      d2( cis4) r |
      r4 cis( d8) r fis r |
      b, r g r e r e' r |
      e( d) r4 r2 |
      d8 d e e fis fis d d |
      cis cis d d e e cis cis |
      d d e e fis fis d d |
      cis cis d d e e cis cis |
      d d\f fis e dis b cis dis |
      e g e d cis a b cis |
      d d' d d d d d d |
      d( a) a-. a-. a a a g |
      fis d\p e e fis fis d d |
      cis cis d d e e cis cis |
      d d e e fis fis d d |
      cis cis d d e e cis cis |
      d d\f fis e dis b cis dis |
      e g e d cis a b cis |
      d d' d d d d d d |
      d( a) a-. a-. a a a g |
      fis a, b cis d d e e |
      fis cis d e fis fis g g |
      a a ais ais b4 r |
      e,2.\p( d8 cis) |
      d r d r d r r4 |
    }
  }
  \new Staff \with { instrumentName = "Violoncello" shortInstrumentName = "Vc." midiInstrument = "cello" } \relative g {
    \clef bass \key g \major \time 4/4
    \repeat volta 2 {
      g4\f r8 d g4 r8 d |
      g d g b d4 r |
      c4 r8 a c4 r8 a |
      c a fis a d,4 r |
      g8 g g g g g g g |
      g g g g g g g g |
      g g g g g g g g |
      g g g g g g g g |
      g g a a b b fis fis |
      g g a a b4 r |
      R1 |
      d,2\p( e) |
      c4 c d d |
      b8 r d r g4 r |
      R1 |
      d2( e) |
      c4 c d d |
      g8\sf g g g g\p g g g |
      g\sf g g g g\p g g g |
      g g g g\< g g g g |
      g g fis fis g g e e\! |
      d1\f |
      d1 |
      d8 e fis e d e fis d |
      g a b a g a b gis |
      a a a a a a a a |
      a a, a a a4 r |
      r2 r4 dis8\p r |
      e r d r cis r a r |
      r4 ais( b8) r g r |
      a4 a'4.( gis8 g e) |
      d r e r fis r dis r |
      e r d r cis r a r |
      b r g' r a r a, r |
      d4 r r2 |
      a4 r r2 |
      d4 r r2 |
      a4 r r2 |
      r8 d\f fis e dis b cis dis |
      e g e d cis a b cis |
      d d e fis g g g g |
      a a a a a, a a a |
      d4 r r2 |
      a4\p r r2 |
      d4 r r2 |
      a4 r r2 |
      r8 d\f fis e dis b cis dis |
      e g e d cis a b cis |
      d d e fis g g g g |
      a a a a a, a a a |
      d a b cis d d e e |
      fis8 cis d e fis fis g g |
      a a ais ais b4 r |
      g2\p( a) |
      d,8 r d r d r r4 |
    }
  }
>>
