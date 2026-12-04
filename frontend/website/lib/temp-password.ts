/**
 * Temporary passwords the office reads out or a credentials mail carries,
 * generated in the browser (Add Employee, Super Admin > Schools).
 *
 * They used to be one of a handful of words, "@" and four digits
 * ("Maple@4821"), picked with Math.random: under 17 bits, from a generator
 * that is not meant for secrets. Now two words from 256, one of four symbols
 * and four digits ("MapleTiger#4821"): about 31 bits, from
 * crypto.getRandomValues, and still easy to say over a phone.
 *
 * Same words and shape as the server's own generator
 * (libs/py-common/skolar_common/security.py, readable_password), so a password
 * typed in here and one the server makes look alike. Keep the lists in step.
 */

const WORDS = [
  "Acorn", "Almond", "Amber", "Anchor", "Apple", "Apron", "Arrow", "Aspen", "Atlas",
  "Badge", "Bagel", "Bamboo", "Banjo", "Banyan", "Barley", "Basil", "Basket", "Beacon",
  "Berry", "Birch", "Biscuit", "Bison", "Blanket", "Blossom", "Bonnet", "Branch",
  "Breeze", "Brick", "Bridge", "Brook", "Bubble", "Bucket", "Butter", "Button", "Cabin",
  "Cactus", "Camel", "Candle", "Canoe", "Canyon", "Carrot", "Cashew", "Castle", "Cedar",
  "Cherry", "Chess", "Cinder", "Circle", "Clover", "Cobalt", "Cobra", "Comet", "Copper",
  "Coral", "Cotton", "Crane", "Cricket", "Crystal", "Cypress", "Daisy", "Delta",
  "Desert", "Dolphin", "Dragon", "Drum", "Dune", "Eagle", "Elm", "Ember", "Emerald",
  "Engine", "Falcon", "Feather", "Fern", "Fiddle", "Fig", "Firefly", "Flute", "Forest",
  "Fossil", "Fountain", "Fox", "Galaxy", "Garden", "Garnet", "Gecko", "Ginger",
  "Glacier", "Globe", "Granite", "Grape", "Gravel", "Guitar", "Hammer", "Harbor",
  "Harvest", "Hazel", "Hedge", "Helmet", "Heron", "Hickory", "Hill", "Honey", "Horizon",
  "Igloo", "Iris", "Island", "Ivory", "Jacket", "Jade", "Jasmine", "Jelly", "Jigsaw",
  "Juniper", "Kayak", "Kettle", "Kitten", "Kiwi", "Koala", "Ladder", "Lagoon", "Lake",
  "Lantern", "Lark", "Laurel", "Lemon", "Lemur", "Lily", "Linen", "Lion", "Lizard",
  "Lotus", "Magnet", "Mango", "Maple", "Marble", "Meadow", "Melon", "Meteor", "Mint",
  "Mirror", "Mitten", "Monsoon", "Moose", "Mosaic", "Moth", "Muffin", "Mustard",
  "Nectar", "Needle", "Nest", "Nutmeg", "Oak", "Oasis", "Ocean", "Olive", "Onion",
  "Orange", "Orbit", "Orchid", "Otter", "Owl", "Paddle", "Palace", "Panda", "Papaya",
  "Paper", "Parrot", "Peach", "Peacock", "Pearl", "Pebble", "Pencil", "Pepper", "Piano",
  "Pillow", "Pine", "Planet", "Plum", "Pocket", "Pony", "Poppy", "Prism", "Pumpkin",
  "Puzzle", "Quail", "Quartz", "Quill", "Rabbit", "Radar", "Rainbow", "Raven", "Reef",
  "Ribbon", "River", "Robin", "Rocket", "Rose", "Saddle", "Saffron", "Sage", "Sailor",
  "Salmon", "Sapphire", "Satin", "Scarf", "Seal", "Shadow", "Shell", "Silver",
  "Sketch", "Snow", "Sparrow", "Spice", "Spruce", "Squirrel", "Statue", "Stone",
  "Storm", "Summit", "Sunset", "Swan", "Table", "Tamarind", "Tango", "Teapot", "Temple",
  "Thistle", "Thunder", "Tiger", "Timber", "Toffee", "Tomato", "Topaz", "Tower",
  "Tractor", "Trumpet", "Tulip", "Tunnel", "Turtle", "Umbrella", "Valley", "Velvet",
  "Violet", "Violin", "Voyage", "Wagon", "Walnut", "Walrus", "Willow", "Window",
  "Winter", "Wizard", "Yak", "Yarn", "Zebra",
] as const;
const SYMBOLS = "@#$%";

/** A uniform whole number in [0, n), from the browser's secure random source.
 *  Draws past the last full multiple of n are thrown away, so no value is
 *  more likely than another. */
function secureBelow(n: number): number {
  const limit = Math.floor(2 ** 32 / n) * n;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    const draw = buf[0] ?? limit;
    if (draw < limit) return draw % n;
  }
}

/** A temporary password that is hard to guess and easy to read aloud,
 *  e.g. "MapleTiger#4821". */
export function readablePassword(): string {
  const word = () => WORDS[secureBelow(WORDS.length)] ?? WORDS[0];
  const symbol = SYMBOLS.charAt(secureBelow(SYMBOLS.length));
  const digits = String(secureBelow(10_000)).padStart(4, "0");
  return `${word()}${word()}${symbol}${digits}`;
}
