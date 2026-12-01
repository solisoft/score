# The admin section's first screen (#399): the figures of the accounts,
# the sign-ups week by week, the newest accounts.
class AdminDashboardController < AdminBaseController
  # GET /admin
  def index
    now = @_now
    @figures = AdminReport.figures(now)
    @weeks = AdminReport.weekly_signups(now)
    @peak = [@weeks.map(&:count).max(), 1].max()
    @newest = AdminReport.newest(8)
    @title = "Admin"
    @description = "The site's accounts."
  end
end
