<script setup lang="ts">
import { ref } from "vue";
import "@solisoft/eui-score";
import type { Note } from "@solisoft/eui-score";

const minuet = `\\relative c'' { \\key g \\major \\time 3/4 d4 g,8( a b c) | d4 g, g | e' c8( d e fis) | g4 g, g \\bar "|." }`;
const picked = ref<Note | null>(null);
</script>

<template>
  <score-sheet :source.prop="minuet" staff-space="8" note-events :marks.prop="picked ? { [picked.item]: '#d33' } : {}" @noteclick="picked = ($event as CustomEvent<Note>).detail" />
  <p id="picked">{{ picked ? `You clicked ${picked.text}` : "Click a note." }}</p>
</template>
