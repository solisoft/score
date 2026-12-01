# The editor's keys of one's own (#1030), kept on the account: { action:
# combo }, an action of the editor (shortcuts.js's REBINDABLE) given a key
# other than its usual one ("Ctrl+Alt+Shift+K", "F2", "]"). The editor
# knows the actions and the keys they may not take; what is kept here has
# their shape, no more than EDITOR_SHORTCUTS_MAX of them.
const EDITOR_SHORTCUTS_MAX = 60
# An action's name, as shortcuts.js writes them ("tie", "paste-special").
const EDITOR_SHORTCUT_ACTION = "^[a-z][a-z-]{0,29}$"
# A key as shortcuts.js's comboOf writes it (and its COMBO checks).
const EDITOR_SHORTCUT_COMBO = "^(?:Ctrl\\+)?(?:Alt\\+)?(?:Shift\\+)?"
+ "(?:[A-Z0-9]|Space|[A-Z][A-Za-z0-9]{1,15}|[^\\sA-Za-z0-9])$"

class EditorShortcuts
  # Why `wanted` cannot be kept (a sentence), or nil when it can.
  static def refusal(wanted)
    return "Shortcuts are a list of actions and their keys." unless type(wanted) == "hash"
    return "No more than #{EDITOR_SHORTCUTS_MAX} shortcuts." if wanted.keys.length > EDITOR_SHORTCUTS_MAX

    strange = wanted.keys.find do |action|
      combo = wanted[action]
      !Regex.matches(EDITOR_SHORTCUT_ACTION, action.to_s) || type(combo) != "string" ||
          !Regex.matches(EDITOR_SHORTCUT_COMBO, combo)
    end
    return "Not a shortcut: #{strange.to_s.substring(0, 40)}." unless strange.nil?

    nil
  end

  # `user`'s keys, {} without any.
  static def of(user)
    kept = user&.shortcuts
    type(kept) == "hash" ? kept : {}
  end
end
