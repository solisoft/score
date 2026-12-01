// <score-sheet> in React's JSX (React 19, which hands custom elements their
// properties and events). Opt in from any .ts/.tsx file of the app:
//
//   import type {} from "@solisoft/eui-score/jsx";
//
// Events are the element's own, lower case: `onnoteclick`, `onnotehover`,
// `onrender`, `onrefuse`.

import type { DetailedHTMLProps, HTMLAttributes } from "react";
import type { Marks, Note, ScoreSheetElement } from "./index.js";

export interface ScoreSheetProps extends DetailedHTMLProps<HTMLAttributes<ScoreSheetElement>, ScoreSheetElement> {
  /** The LilyPond source. */
  source?: string;
  /** A .ly file to fetch instead. */
  src?: string;
  marks?: Marks;
  width?: number | string;
  "staff-space"?: number | string;
  /** Fire noteclick and notehover. */
  "note-events"?: boolean;
  onnoteclick?: (event: CustomEvent<Note>) => void;
  onnotehover?: (event: CustomEvent<Note | null>) => void;
  onrender?: (event: CustomEvent<{ width: number; ms: number }>) => void;
  onrefuse?: (event: CustomEvent<string>) => void;
}

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "score-sheet": ScoreSheetProps;
    }
  }
}
