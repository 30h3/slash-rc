// Insults, slurs, sexual and hate words that no user name may have: clear cases only, in the languages that are common where slash-rc is offered. They stand here in
// base64, so that nobody has to read them who only looks at the code. It hides nothing from whoever wants to know.
//
// To add one: in small letters a to z (or digits only), `printf %s <word> | base64`, without the = at the end, into one of the two lists. ANYWHERE: also as a part of
// a longer word, for what ordinary words and names don't have in them. ALONE: only between hyphens or beside digits, for the short ones. If an ordinary word has one
// in it all the same, that word goes into FINE. handles.mjs says how a name is compared, and accounts/test/handles.test.mjs has names that have to pass.
const read = (text) => text.trim().split(/\s+/).map((one) => atob(one));

export const ANYWHERE = read(`
  YWxxYWVkYQ YW1jaWs YW5hbHNleA YXJyb21iYWRv YXJzY2hsb2No YXJzZWhvbGU YXNzaG9sZQ YmFzdGFyZA YmlnZGljaw Yml0Y2g Ymxvd2pvYg Ymx5YXQ Ym91Z25vdWxl
  YnJhbmxldXI YnVjZXRh YnVsbHNoaXQ Y2Ficm9u Y2FyYWxobw Y2F6em8 Y2hpbGRwb3Ju Y2h1cGFwb2xsYQ Y29ja3N1Y2s Y29nbGlvbmU Y29ubmFyZA Y29ubmFzc2U Y3Vtc2hvdA
  Y3VudA Y3V6YW8 ZGlja2hlYWQ ZGlja3BpYw ZGlja3N1Y2s ZGlsZG8 ZGlvY2FuZQ ZGlwc2hpdA ZHVtYmFzcw ZWF0c2hpdA ZW5jdWxl ZmFnZ290 Zmlja2RpY2g Zmlja2Vu
  ZmlsaG9kYXB1dGE Zmlsc2RlcHV0ZQ Zm9kYXNl Zm90emU ZnJvY2lv ZnVjaw Z2FzdGhlamV3cw Z2lsaXBvbGxhcw Z29kdmVyZG9tbWU aGFuZGpvYg aGVudGFp aGlqb2RlcHV0YQ
  aGlqb3B1dGE aGl0bGVy aG9seXNoaXQ aHVyZW5zb2hu amFja2Fzcw amViYWM aml6eg anVkZW5oYXNz anVkZW5zYXU a2Fua2VyaG9lcg a2lsbGdheXM a2lsbGpld3M
  a2lsbHlvdXJzZWxm a2luZGVyZmljaw a2xvb3R6YWs a251bGxh a3Vyd2E bWFyaWNvbg bWVyZGE bWVyZGU bWllcmRh bWluY2hpYQ bWlzc2dlYnVydA bmVnZXJzYXU bmVvbmF6aQ
  bmlnZ2E bmlnZ2Vy bmlxdWV0YW1lcmU b3Jvc3B1 cGFlZG9waGls cGVkb2ZpbA cGVkb3BoaWw cGVuZGVqbw cGVuaXM cGh1Y2s cGllcmRvbA cGl6ZGVj cG9tcGlubw cG9yY29kaW8
  cG9ybmh1Yg cG9ybm8 cG9ybnN0YXI cHVuaGV0YQ cHVzc3k cHV0YWlu cHV0YW1hZHJl cHV0dGFuYQ cmFnaGVhZA cmV0YXJkZWQ cmljY2hpb25l c2FsYXVk c2Fsb3Bl c2FuZG5pZ2c
  c2NoZWlzcw c2NobGFtcGU c2Nod2Fuemx1dHNjaA c2Nod3VjaHRlbA c2hlbWFsZQ c2hpdGFzcw c2hpdGJhZw c2hpdGZhY2U c2hpdGhlYWQ c2hpdGhvbGU c2llZ2hlaWw c2lrdGly
  c2t1cnd5c3lu c2x1dA c3Ryb256YQ c3Ryb256bw c3Vja215ZGljaw dG93ZWxoZWFk dW50ZXJtZW5zY2g dmFmZmFuY3Vsbw dmFnaW5h d2Fuaw d2V0YmFjaw d2hpdGVwb3dlcg
  d2hpdGVwcmlkZQ d2hvcmU d2ljaHNlcg eWFycmFr emlnZXVuZXI
`);
export const ALONE = new Set(read(`
  MTQ4OA YW5hbA YW51cw YXJzY2g YXJzZQ YXNz YmVhbmVy Ym9jZXRh Y2hpbms Y2h1ag Y2lwYQ Y29jaw Y291aWxsZQ Y291aWxsZXM Y3Vsbw ZGFlc2g ZmFn ZmFncw Zmljaw
  ZmlnYQ Zml0dGE Zmxpa2tlcg Zm9kZXI Zm9sbGFy Z29vaw aG9lcg aG9lcmVu aHVyZQ aHVyZW4 aWJuZQ aW5jZXN0 am9kZXI a2FuYWtl a2Fua2Vy a2lrZXM a2tr a3V0 a3lz bHVs
  bWlsZg bmF6aQ bmF6aXM bmVnZXI bmV1a2Vu bmlxdWVy bnV0dGU bnV0dGVu cGFlZG8 cGFraQ cGVkbw cGlyb2Nh cGl6ZGE cG9ybg cG9ycmE cHV0YQ cHV0YXM cHV0ZQ cHV0ZXM
  cHV0bw cHV0b24 cmFwZQ cmFwZXI cmFwaXN0 c2V4 c2hpdA c2hpdHM c2hpdHR5 c3Bhc3Q c3Bhc3Rp c3BpYw c3VkYWNh c3VrYQ dGFwZXR0ZQ dGl0cw dGl0dGVu dGl0dGllcw
  dHJhbm55 dHdhdA dmFkaWE dmVyZ2FzdA dmlhZG8 dmlvbGFkb3I eW91cGlu
`));
// Ordinary words and names with one of these in them.
export const FINE = `
  scunthorpe penistone openis cazzola swank schwank wankel wankhede snigger slutsk pussycat pussywillow emmerdale merdeka
`.trim().split(/\s+/);
