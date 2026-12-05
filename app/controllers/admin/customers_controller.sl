# The customers, for an admin (#399): every account, searched and filtered,
# and one account's whole picture — its scores, what it shares — with what
# an admin may change: signing in unlocked, the address confirmed. Each change made
# is kept as an AdminAction (#544), shown on the account's page.
class AdminCustomersController < AdminBaseController
  # GET /admin/customers — `q` (address or name), `filter` (unconfirmed,
  # admins), `page`
  def index
    @query = params["q"].to_s.trim
    @filter = ADMIN_FILTERS[params["filter"].to_s].nil? ? "" : params["filter"].to_s
    @page = Score.page_number(params["page"])
    found = AdminReport.customers(@query, @filter, @page)
    @users = found["users"]
    @more = found["more"]
    @scores = AdminReport.score_counts(@users)
    @filters = [["unconfirmed", "Not confirmed"], ["admins", "Admins"]]
    @title = "Customers · Admin"
    @description = "Every account of the site."
  end

  # GET /admin/customers/:id — `scores_page`: the page of their scores (#626)
  def show
    @customer = User.find(params["id"])
    @picture = AdminReport.customer(@customer)
    @scores_page = Score.page_number(params["scores_page"])
    @scores = AdminReport.customer_scores(@customer, @scores_page)
    # The scores others share with them, each read through its owner's page.
    @shared_with = ScoreShare.shared_with(@customer)
    @admin_actions = AdminAction.about(@customer._key)
    @title = "#{this.customer.display_name} · Admin"
    @description = "One account of the site."
  end

  # POST /admin/customers/:id/unlock — signing in allowed again
  def unlock
    customer = User.find(params["id"])
    customer.unlock
    @_record("unlock", customer, {})
    @_back(customer, "Signing in is allowed again.")
  end

  # POST /admin/customers/:id/confirm — the address taken as confirmed
  def confirm
    customer = User.find(params["id"])
    return @_back(customer, "The address was confirmed already.") if customer.confirmed?

    customer.confirm_email
    @_record("confirm", customer, {"email": customer.email})
    @_back(customer, "The address is confirmed.")
  end

  # POST /admin/customers/:id/transcription — `allowed` ("true"/"false"): the careful and finest efforts (#1259)
  def transcription
    customer = User.find(params["id"])
    allowed = params["allowed"].to_s == "true"
    customer.allow_fine_transcription(allowed)
    @_record("fine_transcription", customer, {"allowed": allowed})
    @_back(customer, allowed ? "Careful and finest transcription allowed." : "Fast transcription only.")
  end

  private

  # The change kept: which admin made it, to which account, and how.
  def _record(action, customer, details)
    AdminAction.record(current_user(), action, "user", customer._key, details)
  end

  def _back(customer, message)
    flash("notice", message)
    redirect(admin_customer_path(customer))
  end
end
