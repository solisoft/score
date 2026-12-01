\version "2.24.0"
\header {
  title = "Träumerei"
  subtitle = "Kinderszenen, Op. 15 No. 7"
  composer = "Robert Schumann"
  copyright = "Public Domain (Mutopia 504)"
}
\new PianoStaff <<
  \new Staff = "up" <<
    \clef treble \key f \major \time 4/4
    \new Voice = "melody" { \voiceOne \stemUp
 \phrasingSlurUp
 \slurUp
 \tieUp
 \dynamicUp
 \dynamicDown c'4 ( 
 <f'>2 ~ \dynamicUp f'8\p ) e'\< ( f' a' 
 c''8 f''\! ) f''2 ( e''8 d''
 c''8 f'' ) g' ( a' bes' d'' ) f' ( <e' g'>8 
 <f' a'>8 c'' <e' g'>2 ) c'4 (
 f'2 ~ f'8 ) e'\< ( f' a' 
 c''8 a'' \! ) a''4. \( g''8 f'' e''
 f''8 a'' d'' f'' e''4. ees''8
 d''4^"ritard." e'' \acciaccatura{ c''8 } c''4 \) r8 c'8 (
 f'2^"(a tempo)" ~ f'8 ) e'\< ( f' a' 
 c''8 ees''\! ) ees''2 ( d''8 c''
 bes' d'' g' a' bes'4. a'8
 g'4. d'8 ~ d'4 ) r8 f'8 (
 bes'2 ~ bes'8 ) a' ( bes' d'' 
 f''8 bes'' ) bes''2 ( a''8 g''
 f''8 a'' d'' e'' f''4. e''8
 d''4. a'8 ~ a'4^"ritard." g' ) \acciaccatura{c'8} 
 f'2^"(a tempo)" ~ f'8 e'\< ( f' a' 
 c''8\! f'' ) f''2 ( e''8 d''
 c''8 f'' ) g' ( a' bes' d'' ) f' ( <e' g'> 
 <f' a'> c'' <e' g'>2 ) c'4 (
 f'2 ~ f'8 ) e'\< ( f' a' 
 c''8 a'' \! ) a''4.^\fermata ( g''8^"ritardando" f'' d''
 c''8 f'' ) g' ( a' bes' d'' ) g' ( <fis' a'> 
 <g' bes'> d'' ) <d'> \p ( <c' e'> ~ <c' f'>2^\fermata ) }
    \new Voice = "inner" { \voiceTwo \stemDown
 \phrasingSlurDown
 \slurDown
 \tieDown
 s4
 r4 <f c'>2. 
 r4 f'2. ~
 f'4 <e'>2 <c'>4 ~ 
 c'4 c'2 c'4
 r4 <f c'>2.
 r4 <g' a'>2. ~ 
 a'4. <aes'>8 ( g' <c''> e' <fis'> 
 f'2 ) e'4 s4
 r4 <f c'>2. 
 c''8 <bes'> <a'>2 <a'>4 
 g'4. s8 s2
 s4. <c'>8 <bes>4 s4
 r4 <bes f'>2. 
 f''4 e''2 <e''>4
 d''4. s8 s2
 s4. <g'>8 f'4 <e'>
 r4 <f c'>2.
 r4 f'2. ~
 f'4 e'2 c'4 ~
 c'4 c'2 c'4
 r4 <f c'>2.
 r4 <f' g' d''>2. ~
 f'4 e'2 d'4 ~
 d'4 <bes> a2 }
    \new Voice = "cross" { \voiceThree \stemNeutral
 \change Staff = "up"
 s4 s1 s1 s1 s1 
 s1 s1 s1 s1 s1
 \change Staff = "down" \stemUp s8 \slurUp \phrasingSlurUp g8 ( fis a d' ) \change Staff = "up" \stemDown fis' s4
 \change Staff = "up" s4. ees'8 ( d' g' bes c' 
 \change Staff = "down" \stemUp bes8 d' g ) \tieUp a~ a g g, a, \stemNeutral
 s1
 \change Staff = "down" \stemUp s8 d'8 ( cis' e' a' ) \change Staff = "up" \stemNeutral cis'' s4
 s4. \change Staff = "up" \slurDown \stemDown <bes'>8 ( a' d'' ) f' ( g' 
 f' <a'> \change Staff = "down" \stemUp <d'> ) <cis' e'> s4 s8 s8 \stemNeutral
 s1 s1 s1
 s1 s1 s1 s1 s1 }
    \new Voice = "form" { \partial 4
 s4 |
 \repeat volta 1 {
 s1 s1 s1 s1 
 s1 s1 s1 s1 } s1
 s1 s1 s1 s1 s1
 s1 s1 s1 s1 s1
 s1 s1 s1 s1 s1
 \bar "|." }
    \new Voice = "dynamics" { s4\p
 s1 s1 s1 s1 
 s1 s1 s1 s1 s1
 s1 s1 s1 s1 s1
 s1 s1 s1 s1 s1
 s1 s1 s1 s1 s1 }
  >>
  \new Staff = "down" <<
    \clef bass \key f \major \time 4/4
    \new Voice = "tenor" { \voiceOne \stemUp
 \phrasingSlurUp
 \slurUp
 \tieUp
 r4
 f,1 ~
 \tieDown f,4 \tieUp d'2 ( c'8 bes
 a4 ) bes8 ( a g4 ) f8 ( g
 a4 g2 ) r4
 \tieDown f,1 ~ 
 f,4 \tieUp e'2.
 d'4. s8 s4. c'8 (
 b8 g' a b c' ) r8 r4
 f,1
 r8 s8 s4 d'2 ~
 d'4. s8 s2
 s1
 s1
 r8 s8 s4 a'2 ~
 a'4. s8 s2
 s2 d'4 c'8 r8
 \tieDown f,1 ~
 f,4 \tieUp d'2 ( c'8 bes
 a4 ) bes8 ( a g4 ) f8 ( g
 a4 g2 ) r4
 \tieDown f,1 ~
 f,4 \tieUp s2.
 s4 bes8 ( a g4 ) s4
 s4 <c g>4 ~ <c f,>2_\fermata }
    \new Voice = "bass" { \voiceTwo \stemDown
 \phrasingSlurDown
 \slurDown
 \dynamicDown
 \tieUp
 s4
 f,4 \stemUp \tieUp <c a>2. ~
 <c a>4 \tieDown \grace{ bes,16 f ~ } \stemDown <f>2.
 <c>4 c2 \p <a,>8 \< ( <c>8
 <f>4 \! ) <c>8 ( <d> c bes, g, a, 
 f,4 ) \stemUp \tieUp <c a>2. ~
 <c a>4 \grace{ cis16 a ~ } \tieDown \stemDown a2. ~
 <a d>4. \tieUp <f c'>8 ~ <g c'>4. \tieDown <a>8
 g2 c8 ( <d> <bes,> <g,>
 f,4 ) \stemUp <c a>2. \stemDown
 s8 <c>8 d2 ~ d8 <fis>8
 g4. <c fis>8 <d g>4. <ees>8
 d4. d8 ( ~ d g <g,> <a,>
 bes,,4 ) <f d'>2.
 s8 <g>8 a2 ~ a8\< <cis'>
 d'4.\! <g cis'>8 <a d'>4. bes8
 a2 ~ a8 <bes> ~ bes <c> 
 f,4 \stemUp \tieUp <c a>2. ~
 <c a>4 \tieDown \grace{ bes,16 f ~ } \stemDown f2.
 c4 c2 <a,>8 ( <c>8
 <f>4 ) <c>8 ( <d> c bes, g, a,
 f,4 ) \stemUp \tieUp <c a>2. ~
 <c a>4 \tieDown <g, b, b>2.^\fermata \stemDown
 <c a c'>4 c2 \slurUp <bes, g>8 ( <d a>8
 <g bes>4 ) c8 c, s2 }
    \new Voice = "pedal" { s4 
 s4\sustainOn s2. 
 s8\sustainOff s8\sustainOn s2 s4\sustainOff
 s1 
 s1
 s4\sustainOn s2.
 s8\sustainOff s8\sustainOn s2 s8 s8\sustainOff 
 s1 
 s1
 s8\sustainOn s8 s2 s8 s8\sustainOff
 s1 
 s1 
 s1 
 s8\sustainOn s8 s2 s8 s8\sustainOff
 s1
 s1 
 s1 
 s4\sustainOn s2. 
 s8\sustainOff s8\sustainOn s2 s4\sustainOff
 s1
 s1 
 s4\sustainOn s2. 
 s4\sustainOff s2\sustainOn s8 s8\sustainOff
 s1 
 s4 s4\sustainOn s4\sustainOff s4 }
  >>
>>
