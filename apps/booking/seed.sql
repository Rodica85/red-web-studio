-- Sample salon for local testing (same data as the Willow & Thames demo).
INSERT OR REPLACE INTO salons (id, name, phone, address, hours, accent, deposit_rule)
VALUES ('willow-thames', 'Willow & Thames', '01235 000 000', 'Market Place, Abingdon-on-Thames, OX14',
  '{"0":null,"1":null,"2":[540,1080],"3":[540,1080],"4":[540,1200],"5":[540,1080],"6":[510,960]}',
  '#a8875a', '[[0,1000],[6000,2000]]');

INSERT OR REPLACE INTO services (salon_id, id, category, name, duration_min, price_pence, sort) VALUES
  ('willow-thames', 'cut-f', 'Cut & Style', 'Women''s cut & blow-dry', 60, 4800, 1),
  ('willow-thames', 'cut-m', 'Cut & Style', 'Men''s cut', 30, 2400, 2),
  ('willow-thames', 'blow', 'Cut & Style', 'Blow-dry', 45, 3000, 3),
  ('willow-thames', 'kids', 'Cut & Style', 'Children''s cut (under 12)', 30, 1600, 4),
  ('willow-thames', 'roots', 'Colour', 'Root tint', 90, 6200, 5),
  ('willow-thames', 'full', 'Colour', 'Full head colour', 120, 8500, 6),
  ('willow-thames', 'bal', 'Colour', 'Balayage', 180, 14000, 7),
  ('willow-thames', 'toner', 'Colour', 'Gloss & toner', 45, 3500, 8),
  ('willow-thames', 'treat', 'Treatments', 'Bond repair treatment', 30, 2800, 9),
  ('willow-thames', 'updo', 'Treatments', 'Occasion up-do', 60, 5500, 10);

INSERT OR REPLACE INTO staff (salon_id, id, name, role, color, days, services, sort) VALUES
  ('willow-thames', 'emma', 'Emma', 'Founder & Senior Stylist', '#8a6d45', '[2,3,4,5,6]', NULL, 1),
  ('willow-thames', 'priya', 'Priya', 'Colour Specialist', '#9a6464', '[2,3,4,5]', NULL, 2),
  ('willow-thames', 'tom', 'Tom', 'Stylist & Barber', '#4d5a66', '[3,4,5,6]', '["cut-m","cut-f","blow","kids","treat"]', 3);
