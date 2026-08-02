// WCAG relative luminance + contrast ratio.
const lin = c => { c/=255; return c <= 0.03928 ? c/12.92 : Math.pow((c+0.055)/1.055, 2.4); };
const L = hex => { const [r,g,b]=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
  return 0.2126*lin(r)+0.7152*lin(g)+0.0722*lin(b); };
const ratio = (a,b) => { const [x,y]=[L(a),L(b)].sort((p,q)=>q-p); return (x+0.05)/(y+0.05); };

const checks = [
  ["light --ink1 on lightest bg", "#2B2621", "#FDFBF7", 4.5],
  ["light --ink2 on lightest bg", "#6B6158", "#FDFBF7", 4.5],
  ["light --ink2 on darkest bg",  "#6B6158", "#F7F2EA", 4.5],
  ["night --ink1 on darkest bg",  "#EDEAE5", "#171A21", 4.5],
  ["night --ink2 on darkest bg",  "#A8A29B", "#171A21", 4.5],
  ["night --ink2 on lightest bg", "#A8A29B", "#1C202A", 4.5],
  ["night surface text",          "#EDEAE5", "#212630", 4.5],
  ["tile ink: mint",              "#256B49", "#D8F5E3", 4.5],
  ["tile ink: butter",            "#8A6B12", "#FFF4CC", 4.5],
  ["tile ink: sky",               "#245C86", "#D9ECFB", 4.5],
  ["tile ink: sand",              "#71583A", "#F0E6D8", 4.5],
  ["tile ink: aqua",              "#1F6A6A", "#D5F2F2", 4.5],
  ["tile ink: blush",             "#9B3B52", "#FFE1E6", 4.5],
  ["tile ink: peach",             "#9C5527", "#FFE7D3", 4.5],
  ["tile ink: sage",              "#4C6635", "#E4EEDA", 4.5],
  ["tile ink: lilac",             "#553C8B", "#E9E1FA", 4.5],
  ["tile ink: rose",              "#8C3670", "#FADCEF", 4.5],
  ["night tile: blush",           "#FFD1DA", "#43222B", 4.5],
  ["night tile: peach",           "#FFDABC", "#452A19", 4.5],
  ["night tile: butter",          "#FFECB3", "#3F3313", 4.5],
  ["night tile: mint",            "#C2EED2", "#193A2A", 4.5],
  ["night tile: sage",            "#D9E8CA", "#2E3B26", 4.5],
  ["night tile: sky",             "#CBE4F8", "#183044", 4.5],
  ["night tile: lilac",           "#DBCFF5", "#2E2343", 4.5],
  ["night tile: rose",            "#F6CFEA", "#3F1E35", 4.5],
  ["night tile: sand",            "#E8DAC7", "#382D21", 4.5],
  ["night tile: aqua",            "#C2ECEC", "#143A39", 4.5],
  ["night day/week pill",         "#EDEAE5", "#212630", 4.5],
  ["night tile on page bg",       "#193A2A", "#171A21", 1.05],
  ["night sheet title",           "#EDEAE5", "#212630", 4.5],
  ["night sheet label",           "#A8A29B", "#212630", 4.5],
  ["night sheet input text",      "#EDEAE5", "#2B313D", 4.5],
  ["night step chip",             "#EDEAE5", "#2A2F39", 4.5],
  ["night danger button",         "#FFB4A0", "#2F2A2C", 4.5],
  ["night note text",             "#F2DFA6", "#2A2A26", 4.5],
  ["light sheet title",           "#2B2621", "#ffffff", 4.5],
  ["light sheet label",           "#6B6158", "#ffffff", 4.5],
  // Person filter: selection is a full inversion, so the SELECTED pair is the
  // tile pair reversed — identical ratio, but assert it so nobody "improves"
  // the selected fill later without noticing it drops below AA.
  ["chip selected: mint",         "#D8F5E3", "#256B49", 4.5],
  ["chip selected: butter",       "#FFF4CC", "#8A6B12", 4.5],
  ["chip selected: peach",        "#FFE7D3", "#9C5527", 4.5],
  ["chip selected: sky",          "#D9ECFB", "#245C86", 4.5],
  ["chip selected: rose",         "#FADCEF", "#8C3670", 4.5],
  ["chip night sel: mint",        "#193A2A", "#C2EED2", 4.5],
  ["chip night sel: sky",         "#183044", "#CBE4F8", 4.5],
  ["All chip light unselected",   "#2B2621", "#ffffff", 4.5],
  ["All chip light selected",     "#ffffff", "#2B2621", 4.5],
  ["All chip night unselected",   "#EDEAE5", "#212630", 4.5],
  ["All chip night selected",     "#212630", "#EDEAE5", 4.5],
];
let bad=0;
for (const [name, fg, bg, min] of checks) {
  const r = ratio(fg,bg);
  const ok = r >= min;
  if (!ok) bad++;
  console.log(`  ${ok?"PASS":"FAIL"}  ${r.toFixed(2)}:1  ${name}`);
}
console.log(bad ? `\n${bad} below AA` : "\nall text meets WCAG AA (4.5:1)");
process.exit(bad?1:0);
