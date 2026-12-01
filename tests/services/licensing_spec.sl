describe("Licensing") do
  test("contact_email uses the default when blank or nil, and trims a configured value") do
    assert_eq(Licensing.contact_email(nil), LICENSING_DEFAULT_EMAIL)
    assert_eq(Licensing.contact_email(""), LICENSING_DEFAULT_EMAIL)
    assert_eq(Licensing.contact_email("   "), LICENSING_DEFAULT_EMAIL)
    assert_eq(Licensing.contact_email("  sales@example.com  "), "sales@example.com")
    assert_not(Licensing.email.blank?)
  end

  test("samples names real gallery pieces with English and French labels") do
    samples = Licensing.samples
    assert_gt(samples.length, 0)
    samples.each do |sample|
      assert_not(sample["label_en"].blank?)
      assert_not(sample["label_fr"].blank?)
      assert_not(sample["file"].blank?)
      source = ScoreLibrary.source_named("#{sample["category"]}/#{sample["slug"]}")
      assert_not_null(source, "#{sample["category"]}/#{sample["slug"]}")
    end
  end
end
