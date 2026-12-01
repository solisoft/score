# Migration: jazz_piano_shells — the library's Swing and Jazz ballad piano
# sections played again with the shell voicings their style asks for
# (#1100): the style's "shell" was written under a key its piano patterns
# then took, and every jazz piano had played open voicings. Made by
# scripts/section-seeds.mjs into db/data/house_sections.json; ratings and
# comments are kept.

def up(db)
  changed = SharedSection.refresh_house(JSON.parse(File.read("db/data/house_sections.json")))
  print("#{changed} sections of the library played again")
end

# The open voicings were the bug: nothing to put back.
def down(db)
  nil
end
