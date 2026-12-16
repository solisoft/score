module Collaboration

  class ManageLinks
    static def change_visibility(score, actor, visibility: String) -> String
      return "forbidden" unless score.shareable_by?(actor)
      return "invalid" unless SCORE_VISIBILITIES.includes?(visibility)
      return "missing" unless score.make_visible(visibility)

      adapter(RoomAccess).refresh_access(score)
      "updated"
    end

    static def rotate(score, actor) -> String
      return "forbidden" unless score.shareable_by?(actor)
      return "missing" unless score.new_link

      adapter(RoomAccess).refresh_access(score)
      "updated"
    end
  end
end
