# The transcriber (#1259): the machine that writes songs down as notes
# (deploy/transcriber/worker.py, on rocky-build2), never the site's server.
# It asks for its work (TranscriberController) with a key it made itself and
# never sent anywhere else: this app keeps only its SHA-256, so the key is
# in no file, no setting and no repository here. A new key on the
# transcriber means a new digest here.
#
# TRANSCRIBER_KEY_SHA256, when set, replaces the digest (the specs' key).
const TRANSCRIBER_KEY_DIGEST = "97719cc2ca0adb9aad74c7d4c7badacc0994e665c88d022e33a3d2ef4b2d661a"

class Transcriber
  # The digest a key must have: the environment's, else the transcriber's.
  static def key_digest
    from_env = getenv("TRANSCRIBER_KEY_SHA256").to_s.trim.downcase
    from_env.blank? ? TRANSCRIBER_KEY_DIGEST : from_env
  end

  # Whether `header` (an Authorization header) carries a key whose SHA-256
  # is `digest`.
  static def key_ok?(header, digest)
    text = header.to_s
    return false unless text.starts_with?("Bearer ")

    key = text.substring(7, text.length).trim
    return false if key.length < 32 || key.length > 256

    secure_compare(Crypto.sha256(key), digest.to_s)
  end
end
