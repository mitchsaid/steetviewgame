// Curated arenas: a centre point with dense, walkable Street View coverage.
// Start points are picked at random around the centre each game, so replays differ.
export const ARENAS = [
  { id: 'venice', name: 'Venetian labyrinth', place: 'San Polo, Venice', lat: 45.4373, lng: 12.3302, blurb: 'Bridges, dead ends and alleys a metre wide.' },
  { id: 'tokyo', name: 'Tokyo backstreets', place: 'Shimokitazawa, Tokyo', lat: 35.6616, lng: 139.6679, blurb: 'Tight lanes, sudden corners, nowhere straight for long.' },
  { id: 'london', name: 'London neighbourhood', place: 'Soho, London', lat: 51.5136, lng: -0.1337, blurb: 'A dense grid where one wrong turn shows you to the hunter.' },
  { id: 'paris', name: 'Hilltop village', place: 'Montmartre, Paris', lat: 48.8865, lng: 2.3405, blurb: 'Winding climbs and staircases around the hill.' },
];

export const arenaById = (id) => ARENAS.find((a) => a.id === id);
