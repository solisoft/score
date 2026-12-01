import { useState } from "react";
import "@solisoft/eui-score";
import type {} from "@solisoft/eui-score/jsx";

const minuet = `\\relative c'' { \\key g \\major \\time 3/4 d4 g,8( a b c) | d4 g, g | e' c8( d e fis) | g4 g, g \\bar "|." }`;

export function App() {
  const [picked, setPicked] = useState<{ item: number; text: string } | null>(null);
  return (
    <>
      <score-sheet source={minuet} staff-space="8" note-events marks={picked ? { [picked.item]: "#d33" } : {}} onnoteclick={(e) => setPicked(e.detail)} />
      <p id="picked">{picked ? `You clicked ${picked.text}` : "Click a note."}</p>
    </>
  );
}
