\version "2.24.0"
\header {
  title = "Gymnopédie No. 1"
  subtitle = "à Mademoiselle Jeanne de Bret"
  composer = "Erik Satie"
  copyright = "Public Domain (Mutopia 37)"
}

global = {
  \key d \major
  \time 3/4
}

top = \relative c'' {
  \voiceOne
  \tempo "Lent et douloureux" 4 = 80
  \repeat volta 2 {
    R2. | R2. | R2. | R2. |
    r4 fis4(\pp\< a |
    g fis cis |
    b cis\! d\> |
    a2. |
    fis2.\!) ~ |
    fis2. ~ |
    fis2. ~ |
    fis2. |
    r4 fis'\<( a | g fis cis |
    b cis d\! |
    a2.\> |
    cis2. |
    fis2. |
    e,2.\!) ~ |
    e2. ~ |
    e2. |
    a4(\< b c |
    e d b |
    d c b\! |
    d2.\> ~ |
    d2\!) d4(\< |
    e f g |
    a c, d\! |
    e\> d b |
    d2.\! ~ |
    d2) d4 |
  } \alternative {
    {
      g2.(\< |
      fis2.\! |
      b,4 a b |
      cis d e |
      cis d\> e |
      fis,2. |
      <c' a e c>2.\!) |
      <d a fis d>2. |
    }
    {
      g2.(\< |
      f2.\! |
      b,4 c f |
      e d c |
      e d c\> |
      f,2. |
      <c' a e c>2. |
      <d a f d>2.\!) \bar "|."
    }
  }
}

middle = \relative c' {
  \voiceTwo
  \repeat volta 2 {
    r4 <fis d b>2 |
    r4 <fis cis a>2 |
    r4 <fis d b>2 |
    r4 <fis cis a>2 |
    r4 <fis d b>2 |
    r4 <fis cis a>2 |
    r4 <fis d b>2 |
    r4 <fis cis a>2 |
    r4 <fis d b>2\f |
    r4 <fis cis a>2 |
    r4 <fis d b>2 |
    r4 <fis cis a>2 |
    r4 <fis d b>2\pp |
    r4 <fis cis a>2 |
    r4 <fis d b>2 |
    r4 <fis cis a>2 |
    r4 <fis cis a>2 |
    r4 <fis d b>2 |
    \change Staff = "bass"
    \stemUp
    r4 <b, g>2 |
    r4 <g' d b>2 |
    r4 <d a f>2 |
    r4 <e c a>2\p |
    r4 <e b g>2 |
    r4 <e b g d>2 |
    r4 <d a e c>2 |
    r4 <d a fis c>2 |
    r4 <f c a>2 |
    r4 <e c a>2 |
    r4 <e b g d>2 |
    r4 <d a e c>2 |
    r4 <d a fis c>2 |
  } \alternative {
    {
      \change Staff = "treble"
      \stemDown
      r4 <g e b>2 |
      r4 <fis cis a>2 |
      r4 <fis d b>2 |
      r4 <a' e cis>2 |
      r4 <a fis cis a>2 |
      r4 <d, a>4 <g d b> |
      s2. |
      s2. |
    }
    {
      \change Staff = "treble"
      \stemDown
      r4 <g e b>2 |
      r4 <a f d a>2 |
      r4 <f c a>2 |
      r4 <a' e c>2 |
      r4 <a f c a>2 |
      r4 <d, a>4 <g d b> |
      s2. |
      s2. |
    }
  }
}

bottom = \relative c {
  \voiceTwo
  \repeat volta 2 {
    g2. | d2. | g2. | d2. |
    g2. | d2. | g2. | d2. |
    g2. | d2. | g2. | d2. |
    g2. | d2. | g2. | d2. |
    fis2. | b,2. | e2. | e2. | d2. |
    a2. | d2. | d2. | d2. | d2. |
    d2. | d2. | d2. | d2. | d2. |
  } \alternative {
    {
      e2. | fis2. | b,2. | e2. | e2. |
      << { r4 b' e } \\ { e,2. } >> |
      <g' a,>2. |
      <d a d,>2. |
    }
    {
      e,2. | e2. | e2. | e2. | e2. |
      << { r4 b'' e } \\ { e,2. } >> |
      <g' a,>2. |
      <d a d,>2. |
    }
  }
}

\new PianoStaff <<
  \new Staff = "treble" <<
    \global
    \clef treble
    \new Voice = "melody" { \top }
    \new Voice = "accomp" { \middle }
  >>
  \new Staff = "bass" <<
    \global
    \clef bass
    \new Voice = "bass" { \bottom }
  >>
>>
