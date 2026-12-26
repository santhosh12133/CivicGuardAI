// Invented reports to show CivicFix with (scripts/demo-data.js). Nobody in here
// exists and nothing in here happened. The places are real so that the map looks
// like the city; the pictures are drawings marked "Sample drawing".

const RESIDENTS = [
  'Ananya Rao', 'Kiran Gowda', 'Deepa Nair', 'Imran Khan', 'Lakshmi Murthy', 'Suresh Babu', 'Priya Hegde', 'Mohan Das',
  'Shabana Begum', 'Arjun Reddy', 'Kavya Shetty', 'Thomas George', 'Nandini Iyer', 'Prakash Naik',
];
const STAFF = ['Meena Kulkarni', 'Ravi Shankar', 'Fathima Bano', 'Joseph Dsouza'];
const CONTRACTORS = ['Sample Constructions', 'Example Roadworks'];

// [street and area, latitude, longitude]
const PLACES = {
  indiranagar: ['100 Feet Road, Indiranagar', 12.9719, 77.6412],
  koramangala: ['80 Feet Road, Koramangala', 12.9352, 77.6245],
  jayanagar: ['11th Main Road, Jayanagar 4th Block', 12.9299, 77.5838],
  malleswaram: ['8th Cross, Malleswaram', 13.0031, 77.571],
  hsr: ['27th Main Road, HSR Layout', 12.9116, 77.6389],
  whitefield: ['Whitefield Main Road, Whitefield', 12.9698, 77.75],
  bellandur: ['Outer Ring Road, Bellandur', 12.9304, 77.6784],
  rajajinagar: ['Dr Rajkumar Road, Rajajinagar', 12.9915, 77.5544],
  basavanagudi: ['Gandhi Bazaar Main Road, Basavanagudi', 12.9455, 77.5715],
  yelahanka: ['Major Sandeep Unnikrishnan Road, Yelahanka', 13.0986, 77.5806],
  btm: ['16th Main Road, BTM Layout', 12.9166, 77.6101],
  hebbal: ['Bellary Road, Hebbal', 13.0358, 77.597],
  banashankari: ['24th Main Road, Banashankari', 12.9255, 77.5605],
  marathahalli: ['Varthur Road, Marathahalli', 12.9559, 77.7019],
  market: ['Avenue Road, KR Market', 12.9668, 77.5772],
  shivajinagar: ['Commercial Street, Shivajinagar', 12.9822, 77.6083],
};

// done: days the repair took. age: days since it was reported. Without `done` it is still open.
const r = (category, place, age, title, description, more = {}) => ({ category, place, age, title, description, ...more });
const REPORTS = [
  // Reported in the last days
  r('pothole', 'indiranagar', 0.2, 'Deep pothole before the signal', 'Two-wheelers are swerving into the next lane to avoid it. It fills with water when it rains.', { supports: 6, priority: 'high' }),
  r('streetlight', 'hsr', 0.4, 'Streetlight not working near the park gate', 'The lane is completely dark after 7 pm. Many people walk here in the evening.', { supports: 3 }),
  r('garbage', 'shivajinagar', 0.7, 'Garbage piled up at the corner', 'It has not been collected for three days and dogs are pulling it onto the road.', { supports: 4 }),
  r('drainage', 'market', 1.1, 'Open drain overflowing onto the footpath', 'Dirty water is running past the shops. One cover slab is missing.', { supports: 9, priority: 'urgent', assigned: 0, due: 2 }),
  r('traffic_signal', 'marathahalli', 1.4, 'Traffic signal has been off since morning', 'Vehicles from all four sides enter at the same time. A traffic constable is managing by hand.', { supports: 11, priority: 'urgent', assigned: 1, due: 1, started: 0.4, notes: ['Technician is on site. The controller has to be replaced.'] }),
  r('fallen_tree', 'jayanagar', 1.8, 'Large branch blocking half the road', 'It came down in last night\'s wind. Cars can pass on one side only.', { supports: 5, priority: 'high', assigned: 2, started: 0.5, notes: ['Tree crew assigned. The road will be cleared today.'] }),
  r('water_supply', 'rajajinagar', 2.3, 'Drinking water pipe leaking', 'Clean water has been running into the drain since yesterday.', { supports: 4, assigned: 3, started: 1, notes: ['Passed to the water supply maintenance team.'] }),
  r('pothole', 'bellandur', 2.6, 'Row of potholes on the service road', 'Three potholes one after another near the bus stop.', { supports: 7, priority: 'high', assigned: 0, due: 4, picture: 3 }),
  r('road_damage', 'whitefield', 3.2, 'Road surface broken after cable work', 'The trench was filled with loose soil and has sunk.', { supports: 3, assigned: 1 }),
  r('garbage', 'btm', 3.9, 'Waste dumped beside the compound wall', 'Construction waste and household garbage together.', { review: ['similar_photo'], picture: 2 }),
  r('streetlight', 'yelahanka', 4.6, 'Four streetlights out in a row', 'From the bus stop to the school gate there is no light.', { supports: 5, priority: 'high', assigned: 2, started: 2, notes: ['Cable fault found. Repair planned for tomorrow evening.'], picture: 2 }),
  r('drainage', 'koramangala', 5.5, 'Blocked drain causes waterlogging', 'After ten minutes of rain the junction is under water.', { supports: 8, priority: 'high', assigned: 0, started: 3, notes: ['Desilting has started from the lower end.'], picture: 2 }),
  r('pothole', 'hebbal', 6.3, 'Pothole on the flyover ramp', 'Hard to see at night.', { supports: 2, assigned: 1, picture: 2, review: ['time_zone_missing'] }),
  // Waiting for longer: overdue
  r('road_damage', 'banashankari', 12, 'Road edge has caved in', 'The edge beside the storm water drain is breaking away.', { supports: 6, priority: 'high', assigned: 1, due: -3, started: 6, notes: ['Estimate prepared, waiting for material.'], picture: 2 }),
  r('streetlight', 'malleswaram', 15, 'Streetlight pole is leaning', 'The pole leans towards the footpath.', { supports: 2, assigned: 2, due: -5, picture: 3 }),
  r('garbage', 'marathahalli', 19, 'Black spot is back near the lake', 'It was cleaned last month and people dump here again.', { supports: 7, assigned: 3, started: 11, due: -2, notes: ['Cleaned twice. A camera and a notice board have been requested.'], picture: 3 }),
  // Repaired
  r('pothole', 'koramangala', 9, 'Pothole outside the hospital entrance', 'Ambulances have to slow down here.', { done: 2, supports: 8, priority: 'urgent' }),
  r('streetlight', 'indiranagar', 8, 'Dark stretch near the metro station', 'Two lights are out.', { done: 3 }),
  r('garbage', 'hsr', 10, 'Bins overflowing at the market', 'The bins have been full since Sunday.', { done: 1, picture: 2 }),
  r('fallen_tree', 'malleswaram', 11, 'Tree fell across the lane', 'The lane is closed.', { done: 0.6, supports: 4, priority: 'urgent', picture: 2 }),
  r('water_supply', 'btm', 13, 'Burst pipe flooding the street', 'Water is entering two houses.', { done: 1.2, supports: 6, priority: 'urgent', picture: 2 }),
  r('drainage', 'jayanagar', 16, 'Manhole cover broken', 'A child nearly fell in.', { done: 1, supports: 9, priority: 'urgent', picture: 3 }),
  r('traffic_signal', 'hebbal', 18, 'Pedestrian signal not working', 'Elderly people cannot cross safely.', { done: 4, picture: 2 }),
  r('pothole', 'rajajinagar', 21, 'Pothole near the school', 'Right where the school buses stop.', { done: 5, supports: 5, picture: 2 }),
  r('garbage', 'yelahanka', 22, 'Leaves and garbage burnt daily', 'The smoke enters the houses.', { done: 2, picture: 3 }),
  r('road_damage', 'bellandur', 25, 'Speed breaker has broken apart', 'Pieces of asphalt lie on the road.', { done: 6, contractor: 0 }),
  r('streetlight', 'basavanagudi', 26, 'Light stays on all day', 'It has been burning day and night for two weeks.', { done: 5, picture: 2 }),
  r('drainage', 'whitefield', 28, 'Sewage smell from an open drain', 'The drain next to the bus stop is uncovered.', { done: 7, supports: 3 }),
  r('pothole', 'btm', 31, 'Pothole in the bus lane', 'Buses swing into the other lane.', { done: 4, supports: 3, contractor: 0, picture: 3 }),
  r('water_supply', 'hsr', 33, 'Leak at the valve chamber', 'The road stays wet all day.', { done: 3 }),
  // Repaired more than 30 days ago: looked at again
  r('pothole', 'marathahalli', 39, 'Two potholes at the U-turn', 'Vehicles brake suddenly.', { done: 5, contractor: 1, check: 'due', supports: 2 }),
  r('garbage', 'koramangala', 41, 'Dumping next to the playground', 'Children play right beside it.', { done: 3, check: 'due', picture: 2 }),
  r('streetlight', 'bellandur', 44, 'No light under the flyover', 'Unsafe for people changing buses.', { done: 6, check: 'due', picture: 3 }),
  r('drainage', 'indiranagar', 46, 'Rainwater does not drain at the junction', 'Knee-deep water after every rain.', { done: 8, check: 'holding', contractor: 0, supports: 4, picture: 2 }),
  r('road_damage', 'hebbal', 49, 'Broken surface on the service road', 'Cracks across the full width.', { done: 9, check: 'holding', contractor: 1, picture: 2 }),
  r('fallen_tree', 'basavanagudi', 51, 'Dead tree leaning over the road', 'It may fall in the next storm.', { done: 2, check: 'holding' }),
  r('pothole', 'jayanagar', 53, 'Pothole at the bus stop', 'Passengers get splashed.', { done: 6, check: 'failed', contractor: 1, supports: 5, priority: 'high', assigned: 1, picture: 3 }),
  r('traffic_signal', 'shivajinagar', 55, 'Signal timer shows nothing', 'The countdown is blank on two sides.', { done: 5, check: 'holding' }),
  r('water_supply', 'malleswaram', 58, 'Low pressure and a leaking joint', 'The tap runs only for an hour.', { done: 6, check: 'holding', picture: 2 }),
  r('garbage', 'banashankari', 61, 'Garbage thrown into the storm drain', 'It will block the drain in the next rain.', { done: 4, check: 'holding', picture: 3 }),
  r('pothole', 'whitefield', 64, 'Large pothole near the tech park gate', 'Traffic backs up every morning.', { done: 5, check: 'holding', contractor: 0, supports: 12 }),
  r('streetlight', 'market', 67, 'Three lights broken on the main road', 'Shopkeepers close early.', { done: 7, check: 'holding' }),
  r('drainage', 'btm', 70, 'Drain slab missing outside the clinic', 'Patients have to step over the gap.', { done: 5, check: 'failed', contractor: 0, supports: 6, priority: 'high', assigned: 0, picture: 3 }),
  r('road_damage', 'yelahanka', 74, 'Uneven patch after pipe laying', 'Two-wheelers skid here.', { done: 10, check: 'holding', contractor: 1 }),
  r('pothole', 'basavanagudi', 79, 'Pothole in front of the temple', 'Very crowded on weekends.', { done: 6, check: 'holding', contractor: 1, picture: 2 }),
  r('garbage', 'rajajinagar', 84, 'Waste left after the weekly market', 'It stays until Tuesday.', { done: 2, check: 'holding' }),
  r('streetlight', 'whitefield', 88, 'Flickering light at the junction', 'It distracts drivers.', { done: 8, check: 'holding', picture: 2 }),
];

module.exports = { CONTRACTORS, PLACES, REPORTS, RESIDENTS, STAFF };
