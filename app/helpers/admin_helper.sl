# Words of the admin section (/admin, #399): dates. A view cannot call
# AdminReport (a service), so what only the pages say lives here.

# A date as the lists show it, "Oct 25, 2026", from unix seconds or an ISO
# string; "" for none.
def admin_day(value)
  return "" if value.to_s.blank?

  text = value.to_s
  stamp = text.contains("-") ? DateTime.parse(text).to_unix : text.to_i
  DateTime.from_unix(stamp).format("%b %-d, %Y")
end
