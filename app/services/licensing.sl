# Commercial licensing details for `/licensing`: contact address (configurable
# through `LICENSING_EMAIL`, defaulting to `olivier@solisoft.net`) and the
# gallery pieces offered in the live browser engraving proof.
const LICENSING_DEFAULT_EMAIL = "olivier@solisoft.net"

class Licensing
  # The address demo and licensing inquiries go to, read from `LICENSING_EMAIL`
  # when set, else the default. Split from the env read so specs cover both.
  static def contact_email(raw = nil)
    cleaned = raw.to_s.trim
    cleaned.blank? ? LICENSING_DEFAULT_EMAIL : cleaned
  end

  # The address configured for this process.
  static def email
    Licensing.contact_email(getenv("LICENSING_EMAIL"))
  end

  # The gallery pieces shown in the live WebAssembly proof on `/licensing`.
  static def samples
    [
      {
        "category": "ensembles",
        "slug": "string-quartet",
        "label_en": "String Quartet",
        "label_fr": "Quatuor à cordes",
        "file": "string-quartet"
      },
      {
        "category": "piano",
        "slug": "fur-elise",
        "label_en": "Für Elise (Piano)",
        "label_fr": "Lettre à Élise (Piano)",
        "file": "fur-elise"
      },
      {
        "category": "ensembles",
        "slug": "jazz-trio",
        "label_en": "Jazz Trio",
        "label_fr": "Trio jazz",
        "file": "jazz-trio"
      }
    ]
  end
end
