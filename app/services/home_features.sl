# What the home page shows of the app (#397), one section a feature group:
# its anchor, eyebrow, heading, one to three short lines, a screenshot of
# the real app (public/images/home/, 1600×1010 JPEG) and where its link goes
# ("playground" or "signup": HomeController#index makes it a path).
# The lines say what the changelog's "app" entries say, shorter. Its words
# are the locale files' (home.features.<id>.*, #471): eyebrow, title, l1…,
# alt and label, in the request's language.
#
# Its `layout` breaks the page's rhythm (#1069): "wide" is a row of its own,
# copy beside a large screenshot, alternating sides; "pair" sits two by two
# on a band of deeper paper; "card" three by three, the screenshot above.
const HOME_SHOT_WIDTH = 1600
const HOME_SHOT_HEIGHT = 1010

class HomeFeatures
  static def all
    [
      {
        "id": "editor",
        "layout": "wide",
        "lines": 3,
        "image": "editor.jpg",
        "link": "playground"
      },
      {
        "id": "midi",
        "layout": "wide",
        "lines": 2,
        "image": "midi-view.jpg",
        "link": "signup"
      },
      {
        "id": "together",
        "layout": "pair",
        "lines": 2,
        "image": "together.jpg",
        "link": "signup"
      },
      {
        "id": "sound",
        "layout": "pair",
        "lines": 2,
        "image": "mixer.jpg",
        "link": "playground"
      },
      {
        "id": "practice",
        "layout": "card",
        "lines": 3,
        "image": "practice.jpg",
        "link": "signup"
      },
      {
        "id": "ai",
        "layout": "card",
        "lines": 2,
        "image": "start-photo.jpg",
        "link": "signup"
      },
      {
        "id": "files",
        "layout": "card",
        "lines": 2,
        "image": "export.jpg",
        "link": "playground"
      },
      {
        "id": "sharing",
        "layout": "wide",
        "lines": 3,
        "image": "sharing.jpg",
        "link": "signup"
      }
    ].map do |feature|
      words = "home.features.#{feature["id"]}"
      {
        "id": feature["id"],
        "eyebrow": SiteText.t("#{words}.eyebrow"),
        "title": SiteText.t("#{words}.title"),
        "lines": (1 ... (feature["lines"] + 1)).map do |n|
          SiteText.t("#{words}.l#{n}")
        end,
        "image": feature["image"],
        "alt": SiteText.t("#{words}.alt"),
        "link": feature["link"],
        "layout": feature["layout"],
        "label": SiteText.t("#{words}.label")
      }
    end
  end

  # The features as the page lays them out (#1069): a "wide" one alone,
  # flipped every other time; consecutive "pair" or "card" ones together.
  static def groups(features)
    result = []
    wide = 0
    features.each do |feature|
      layout = feature["layout"]
      last = result.length > 0 ? result[result.length - 1] : nil
      if layout == "wide"
        result.push({
          "layout": "wide",
          "flip": wide % 2 == 1,
          "features": [feature]
        })
        wide = wide + 1
      elsif !last.nil? && last["layout"] == layout
        last["features"].push(feature)
      else
        result.push({
          "layout": layout,
          "flip": false,
          "features": [feature]
        })
      end
    end
    result
  end
end
