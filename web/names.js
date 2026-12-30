// The two words by which a computer is known in somebody's account for slash-rc Cloud, as in "amber falcon". They come from its public key
// there, so nobody has to tell the account service what a computer is called: the service works them out from the key, the computer from its
// own, and a person compares the two. This file is the one home of both lists, for the computer (Node 20), for the service (accounts/, in
// Cloudflare's runtime) and for the web app, so it imports nothing of Node's.
//
// THE WORDS OF A KEY MAY NEVER CHANGE. Whoever moves, swaps, adds or takes out a word renames everybody's computers, and the words on a
// screen no longer match those on the page. test/names.test.mjs holds a few keys with their words, and a hash of both lists.
//
// They tell computers apart that are there by chance: there are 65536 pairs, so somebody who wants a key with certain words can make one in
// a moment. They prove nothing.
import { fromB64u } from "./encode.js";

const list = (words) => words.trim().split(/\s+/);

// How it looks. Plain words, spelled the same in every kind of English, and none that says something about a computer's state or whether to
// trust it.
export const FIRST = list(`
  agile airy alpine amber ancient aqua arctic artful auburn autumn balmy blue bold brave breezy bright
  brisk bronze bubbly calm carefree cheerful chilly chipper classic clear clever coastal cobalt comfy copper coral
  cosmic crafty creative crimson crisp curious curly cyan dainty dapper daring deft diligent distant dreamy durable
  dusty dynamic eager early earnest electric elegant eloquent emerald epic evergreen exact fabled famous fancy faraway
  fearless festive floral fluent fluffy flying fresh friendly frosty gallant garnet gentle giddy gifted gilded gleaming
  glossy golden graceful gracious grand grassy green handmade happy harmonic hearty helpful heroic historic humble humming
  iconic icy ideal indigo inland intrepid inventive jaunty jazzy jolly jovial jubilant keen kind knitted lakeside
  lavender leafy lemon lilac lively lofty logical loyal lucky luminous lunar lyric magenta magic magnetic majestic
  marble mauve mellow melodic merry mighty mint modern moonlit morning musical nautical navy neat nimble noble
  northern ocean olive opal ornate outdoor pastel patient peaceful pearl peppy pewter placid playful pleasant poetic
  polar polite precise punctual purple quaint quiet quilted quirky radiant rapid regal relaxed resolute restful robust
  rocky round rugged russet rustic sapphire satin scenic seaside sepia serene silent silver slate sleek sleepy
  smart smiling smooth snappy snowy snug soaring sociable solid spacious sparkly speedy spiral splendid spotted spring
  square starlit stately steady stellar striped stylish subtle summer sunlit sunny swift tangy tartan teal thankful
  tidy timely toasty topaz tranquil tropical tuneful turquoise twilight twinkly unique upbeat upland useful valiant velvet
  verdant vibrant vintage violet vivid warm whimsical windy winged winter wise wondrous wooden zesty zigzag zippy
`);

// What it is: an animal or a thing, chosen so that none offends next to any of the words above.
export const SECOND = list(`
  accordion acorn alpaca anchor antelope apricot archway armadillo arrow aspen backpack badger balcony balloon banjo barn
  beacon beetle birch biscuit bison blanket blossom boat bonfire bookcase bottle bridge broom bucket butterfly cabin
  cactus calendar canary candle canoe canyon castle cedar cello chair chestnut chimney chipmunk cinnamon clarinet clover
  comet compass cottage crayon creek cricket crown curtain cushion cypress daffodil deer dolphin dove dragonfly drum
  eagle easel elk engine envelope falcon feather fern festival finch firefly fjord flamingo forest gallery garden
  gazebo gazelle gecko giraffe glacier glider globe gondola guitar hammer hammock harp harvest hedgehog heron horizon
  icicle iguana island jacket jaguar journal kangaroo kayak kestrel kettle koala ladder lagoon lantern lark leaf
  lemur leopard letter library lion llama lobster lotus lynx magnet mammoth mandolin maple market marsh meadow
  medal meerkat mirror mitten mongoose monument moon mountain museum narwhal nebula oasis octopus orbit orchard origami
  osprey ostrich otter owl painting palm pancake panda parade parasol parrot partridge pavilion pebble pelican pencil
  pendulum penguin petal piano pillar planet platypus pony popcorn porcupine postcard pottery prairie pretzel primrose puffin
  pumpkin puzzle pyramid quail quartz radio rainbow reef reindeer ribbon river rocket saddle sailboat salmon sandwich
  sapling saucer scarf scooter seahorse seesaw sketch sled slipper snail snowman sofa sparrow spoon spruce squid
  squirrel staircase stamp starling statue stork suitcase summit sundial sunflower sunrise swan sweater table teapot telescope
  tent thimble thistle tiger toboggan toffee toolbox tortoise toucan tractor treasure treehouse triangle trolley truffle tulip
  turtle umbrella valley village vineyard violin volcano wagon wallaby walrus waterfall wheel willow windmill wombat zebra
`);

// For a key as text (isKey in web/encode.js says whether it is one). Its first two bytes choose the words: a public key is as good as random.
export function wordsOf(key) {
  const [a, b] = fromB64u(key);
  return `${FIRST[a]} ${SECOND[b]}`;
}
