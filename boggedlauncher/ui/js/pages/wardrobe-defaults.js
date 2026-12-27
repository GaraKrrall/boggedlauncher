function paintDefaultSkin(spec) {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext("2d");
  const fill = (x, y, w, h, col) => {
    ctx.fillStyle = col;
    ctx.fillRect(x, y, w, h);
  };

  // Head base
  fill(8, 0, 8, 8, spec.hair);
  fill(16, 0, 8, 8, spec.skinDark);
  fill(0, 8, 8, 8, spec.skin);
  fill(8, 8, 8, 8, spec.skin);
  fill(16, 8, 8, 8, spec.skin);
  fill(24, 8, 8, 8, spec.hair);

  // Hair fringe & sides
  fill(0, 8, 8, 3, spec.hair);
  fill(8, 8, 8, 2, spec.hair);
  fill(8, 10, 1, 2, spec.hair);
  fill(15, 10, 1, 2, spec.hair);
  fill(16, 8, 8, 3, spec.hair);
  if (spec.longHair) {
    fill(24, 11, 8, 5, spec.hair);
    fill(0, 11, 3, 5, spec.hair);
    fill(21, 11, 3, 5, spec.hair);
  }
  // Hair hat overlay accents
  fill(40, 0, 8, 8, spec.hairHi || spec.hair);
  fill(40, 8, 8, 1, spec.hairHi || spec.hair);

  // Eyes & mouth
  fill(9, 12, 2, 1, "#ffffff");
  fill(10, 12, 1, 1, spec.eye);
  fill(13, 12, 2, 1, "#ffffff");
  fill(13, 12, 1, 1, spec.eye);
  fill(11, 13, 2, 1, spec.skinDark);
  fill(10, 14, 4, 1, spec.mouth);

  // Torso
  fill(16, 16, 24, 16, spec.shirtDark);
  fill(20, 20, 8, 12, spec.shirt);
  fill(22, 20, 4, 1, spec.skin);
  if (spec.accent) {
    fill(20, 20, 2, 12, spec.accent);
    fill(26, 20, 2, 12, spec.accent);
  }
  fill(20, 30, 8, 2, spec.belt || spec.shirtDark);

  // Arms (right: 40,16; left: 32,48)
  fill(40, 16, 16, 16, spec.skin);
  fill(40, 16, 16, spec.longSleeve ? 13 : 8, spec.shirt);
  fill(32, 48, 16, 16, spec.skin);
  fill(32, 48, 16, spec.longSleeve ? 13 : 8, spec.shirt);

  // Legs (right: 0,16; left: 16,48)
  fill(0, 16, 16, 16, spec.pants);
  fill(0, 29, 16, 3, spec.shoes);
  fill(16, 48, 16, 16, spec.pants);
  fill(16, 61, 16, 3, spec.shoes);

  return c.toDataURL("image/png");
}

const DEFAULT_SPECS = [
  { id: "default-steve", name: "Steve", variant: "classic", skin: "#c99a78", skinDark: "#ad7d5b", hair: "#3d2719", hairHi: "#4c3221", eye: "#494697", mouth: "#6f4431", shirt: "#19b5b8", shirtDark: "#128f92", pants: "#3b3a9c", shoes: "#5a5a5a" },
  { id: "default-alex", name: "Alex", variant: "slim", skin: "#f0c8a8", skinDark: "#d8ac8a", hair: "#d97736", hairHi: "#e68a47", eye: "#468941", mouth: "#c7856f", shirt: "#6ea854", shirtDark: "#588c42", pants: "#574334", shoes: "#4b4b4b", longHair: true, belt: "#4a3728" },
  { id: "default-noor", name: "Noor", variant: "slim", skin: "#9e6847", skinDark: "#855234", hair: "#2b1c15", hairHi: "#3a271e", eye: "#2f221b", mouth: "#754632", shirt: "#c43838", shirtDark: "#9c2a2a", pants: "#384b6e", shoes: "#2c2c34", longHair: true, accent: "#8c2424" },
  { id: "default-sunny", name: "Sunny", variant: "classic", skin: "#d9a47c", skinDark: "#bd8861", hair: "#262326", hairHi: "#353136", eye: "#2f4e2e", mouth: "#9b644a", shirt: "#389c4d", shirtDark: "#2c7d3d", pants: "#3868b0", shoes: "#3c3c44", accent: "#2b5699" },
  { id: "default-ari", name: "Ari", variant: "classic", skin: "#dca882", skinDark: "#bf8c68", hair: "#994626", hairHi: "#b05633", eye: "#3a5a3a", mouth: "#a86b52", shirt: "#e09c3e", shirtDark: "#bd7f2b", pants: "#287d7d", shoes: "#3c3028", longHair: true },
  { id: "default-zuri", name: "Zuri", variant: "classic", skin: "#825236", skinDark: "#6a4028", hair: "#1f1814", hairHi: "#2e241f", eye: "#281d18", mouth: "#5c3624", shirt: "#cc3b3b", shirtDark: "#a62d2d", pants: "#c7b28f", shoes: "#3a322d", belt: "#4a382c" },
  { id: "default-makena", name: "Makena", variant: "slim", skin: "#73462e", skinDark: "#5c3622", hair: "#211614", hairHi: "#30201d", eye: "#281c18", mouth: "#522f1e", shirt: "#d9a42e", shirtDark: "#b5851f", pants: "#9e4b45", shoes: "#2c2424", longHair: true },
  { id: "default-kai", name: "Kai", variant: "classic", skin: "#edd0b4", skinDark: "#d4b294", hair: "#e8cb68", hairHi: "#f2da80", eye: "#3b5e8c", mouth: "#b5826b", shirt: "#5e2d6e", shirtDark: "#472054", pants: "#2b2538", shoes: "#1f1b29", longSleeve: true, accent: "#391a45" },
  { id: "default-efe", name: "Efe", variant: "slim", skin: "#a86f4c", skinDark: "#8f5a3a", hair: "#7e57a8", hairHi: "#946bc2", eye: "#3b2838", mouth: "#7d4b36", shirt: "#9dc2c2", shirtDark: "#7ea6a6", pants: "#2c2433", shoes: "#1e1a24", longSleeve: true, belt: "#4a3854" }
];

let cachedDefaults = null;

export function getDefaultSkins() {
  if (!cachedDefaults) {
    cachedDefaults = DEFAULT_SPECS.map((s) => ({
      id: s.id,
      name: s.name,
      variant: s.variant,
      dataUrl: paintDefaultSkin(s),
      isDefault: true
    }));
  }
  return cachedDefaults;
}
