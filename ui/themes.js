// Aus der bisherigen Version übernommen: eingebaute Themes, Symbole und Farben
const BUILTIN_THEMES = {
 "system": {
  "name": "System (Standard)",
  "dark": null,
  "bg": "#1e1e1e",
  "fg": "#d4d4d4",
  "palette": [
   "#1e1e1e",
   "#f44747",
   "#6a9955",
   "#d7ba7d",
   "#569cd6",
   "#c586c0",
   "#4ec9b0",
   "#d4d4d4",
   "#808080",
   "#f44747",
   "#b5cea8",
   "#dcdcaa",
   "#9cdcfe",
   "#d16969",
   "#4ec9b0",
   "#ffffff"
  ]
 },
 "dracula": {
  "name": "Dracula",
  "dark": true,
  "bg": "#282a36",
  "fg": "#f8f8f2",
  "cursor": "#f8f8f2",
  "selection": "#44475a",
  "sidebar": "#21222c",
  "card": "#44475a",
  "accent": "#bd93f9",
  "palette": [
   "#21222c",
   "#ff5555",
   "#50fa7b",
   "#f1fa8c",
   "#bd93f9",
   "#ff79c6",
   "#8be9fd",
   "#f8f8f2",
   "#6272a4",
   "#ff6e6e",
   "#69ff94",
   "#ffffa5",
   "#d6acff",
   "#ff92df",
   "#a4ffff",
   "#ffffff"
  ]
 },
 "catppuccin-mocha": {
  "name": "Catppuccin Mocha",
  "dark": true,
  "bg": "#1e1e2e",
  "fg": "#cdd6f4",
  "cursor": "#f5e0dc",
  "selection": "#45475a",
  "sidebar": "#181825",
  "card": "#313244",
  "accent": "#cba6f7",
  "palette": [
   "#45475a",
   "#f38ba8",
   "#a6e3a1",
   "#f9e2af",
   "#89b4fa",
   "#f5c2e7",
   "#94e2d5",
   "#bac2de",
   "#585b70",
   "#f38ba8",
   "#a6e3a1",
   "#f9e2af",
   "#89b4fa",
   "#f5c2e7",
   "#94e2d5",
   "#a6adc8"
  ]
 },
 "nord": {
  "name": "Nord",
  "dark": true,
  "bg": "#2e3440",
  "fg": "#d8dee9",
  "cursor": "#d8dee9",
  "selection": "#434c5e",
  "sidebar": "#3b4252",
  "card": "#434c5e",
  "accent": "#88c0d0",
  "palette": [
   "#3b4252",
   "#bf616a",
   "#a3be8c",
   "#ebcb8b",
   "#81a1c1",
   "#b48ead",
   "#88c0d0",
   "#e5e9f0",
   "#4c566a",
   "#bf616a",
   "#a3be8c",
   "#ebcb8b",
   "#81a1c1",
   "#b48ead",
   "#8fbcbb",
   "#eceff4"
  ]
 },
 "gruvbox-dark": {
  "name": "Gruvbox Dark",
  "dark": true,
  "bg": "#282828",
  "fg": "#ebdbb2",
  "cursor": "#ebdbb2",
  "selection": "#504945",
  "sidebar": "#1d2021",
  "card": "#3c3836",
  "accent": "#fabd2f",
  "palette": [
   "#282828",
   "#cc241d",
   "#98971a",
   "#d79921",
   "#458588",
   "#b16286",
   "#689d6a",
   "#a89984",
   "#928374",
   "#fb4934",
   "#b8bb26",
   "#fabd2f",
   "#83a598",
   "#d3869b",
   "#8ec07c",
   "#ebdbb2"
  ]
 },
 "one-dark": {
  "name": "One Dark",
  "dark": true,
  "bg": "#282c34",
  "fg": "#abb2bf",
  "cursor": "#528bff",
  "selection": "#3e4451",
  "sidebar": "#21252b",
  "card": "#2c313a",
  "accent": "#61afef",
  "palette": [
   "#282c34",
   "#e06c75",
   "#98c379",
   "#e5c07b",
   "#61afef",
   "#c678dd",
   "#56b6c2",
   "#abb2bf",
   "#5c6370",
   "#e06c75",
   "#98c379",
   "#e5c07b",
   "#61afef",
   "#c678dd",
   "#56b6c2",
   "#ffffff"
  ]
 },
 "tokyo-night": {
  "name": "Tokyo Night",
  "dark": true,
  "bg": "#1a1b26",
  "fg": "#c0caf5",
  "cursor": "#c0caf5",
  "selection": "#283457",
  "sidebar": "#16161e",
  "card": "#24283b",
  "accent": "#7aa2f7",
  "palette": [
   "#15161e",
   "#f7768e",
   "#9ece6a",
   "#e0af68",
   "#7aa2f7",
   "#bb9af7",
   "#7dcfff",
   "#a9b1d6",
   "#414868",
   "#f7768e",
   "#9ece6a",
   "#e0af68",
   "#7aa2f7",
   "#bb9af7",
   "#7dcfff",
   "#c0caf5"
  ]
 },
 "solarized-dark": {
  "name": "Solarized Dark",
  "dark": true,
  "bg": "#002b36",
  "fg": "#839496",
  "cursor": "#93a1a1",
  "selection": "#073642",
  "sidebar": "#073642",
  "card": "#073642",
  "accent": "#268bd2",
  "palette": [
   "#073642",
   "#dc322f",
   "#859900",
   "#b58900",
   "#268bd2",
   "#d33682",
   "#2aa198",
   "#eee8d5",
   "#002b36",
   "#cb4b16",
   "#586e75",
   "#657b83",
   "#839496",
   "#6c71c4",
   "#93a1a1",
   "#fdf6e3"
  ]
 },
 "solarized-light": {
  "name": "Solarized Light",
  "dark": false,
  "bg": "#fdf6e3",
  "fg": "#657b83",
  "cursor": "#586e75",
  "selection": "#eee8d5",
  "sidebar": "#eee8d5",
  "card": "#eee8d5",
  "accent": "#268bd2",
  "palette": [
   "#073642",
   "#dc322f",
   "#859900",
   "#b58900",
   "#268bd2",
   "#d33682",
   "#2aa198",
   "#eee8d5",
   "#002b36",
   "#cb4b16",
   "#586e75",
   "#657b83",
   "#839496",
   "#6c71c4",
   "#93a1a1",
   "#fdf6e3"
  ]
 },
 "github-dark": {
  "name": "GitHub Dark",
  "dark": true,
  "bg": "#0d1117",
  "fg": "#e6edf3",
  "cursor": "#58a6ff",
  "selection": "#264f78",
  "sidebar": "#010409",
  "card": "#161b22",
  "accent": "#58a6ff",
  "palette": [
   "#484f58",
   "#ff7b72",
   "#3fb950",
   "#d29922",
   "#58a6ff",
   "#bc8cff",
   "#39c5cf",
   "#b1bac4",
   "#6e7681",
   "#ffa198",
   "#56d364",
   "#e3b341",
   "#79c0ff",
   "#d2a8ff",
   "#56d4dd",
   "#ffffff"
  ]
 },
 "rose-pine": {
  "name": "Rosé Pine",
  "dark": true,
  "bg": "#191724",
  "fg": "#e0def4",
  "cursor": "#e0def4",
  "selection": "#403d52",
  "sidebar": "#1f1d2e",
  "card": "#26233a",
  "accent": "#c4a7e7",
  "palette": [
   "#26233a",
   "#eb6f92",
   "#31748f",
   "#f6c177",
   "#9ccfd8",
   "#c4a7e7",
   "#ebbcba",
   "#e0def4",
   "#6e6a86",
   "#eb6f92",
   "#31748f",
   "#f6c177",
   "#9ccfd8",
   "#c4a7e7",
   "#ebbcba",
   "#e0def4"
  ]
 },
 "everforest-dark": {
  "name": "Everforest Dark",
  "dark": true,
  "bg": "#2d353b",
  "fg": "#d3c6aa",
  "cursor": "#d3c6aa",
  "selection": "#475258",
  "sidebar": "#232a2e",
  "card": "#343f44",
  "accent": "#a7c080",
  "palette": [
   "#475258",
   "#e67e80",
   "#a7c080",
   "#dbbc7f",
   "#7fbbb3",
   "#d699b6",
   "#83c092",
   "#d3c6aa",
   "#859289",
   "#e67e80",
   "#a7c080",
   "#dbbc7f",
   "#7fbbb3",
   "#d699b6",
   "#83c092",
   "#d3c6aa"
  ]
 },
 "kanagawa": {
  "name": "Kanagawa",
  "dark": true,
  "bg": "#1f1f28",
  "fg": "#dcd7ba",
  "cursor": "#c8c093",
  "selection": "#2d4f67",
  "sidebar": "#16161d",
  "card": "#2a2a37",
  "accent": "#7e9cd8",
  "palette": [
   "#16161d",
   "#c34043",
   "#76946a",
   "#c0a36e",
   "#7e9cd8",
   "#957fb8",
   "#6a9589",
   "#c8c093",
   "#727169",
   "#e82424",
   "#98bb6c",
   "#e6c384",
   "#7fb4ca",
   "#938aa9",
   "#7aa89f",
   "#dcd7ba"
  ]
 },
 "monokai": {
  "name": "Monokai",
  "dark": true,
  "bg": "#272822",
  "fg": "#f8f8f2",
  "cursor": "#f8f8f0",
  "selection": "#49483e",
  "sidebar": "#1e1f1c",
  "card": "#3e3d32",
  "accent": "#a6e22e",
  "palette": [
   "#272822",
   "#f92672",
   "#a6e22e",
   "#f4bf75",
   "#66d9ef",
   "#ae81ff",
   "#a1efe4",
   "#f8f8f2",
   "#75715e",
   "#f92672",
   "#a6e22e",
   "#f4bf75",
   "#66d9ef",
   "#ae81ff",
   "#a1efe4",
   "#f9f8f5"
  ]
 },
 "catppuccin-latte": {
  "name": "Catppuccin Latte",
  "dark": false,
  "bg": "#eff1f5",
  "fg": "#4c4f69",
  "cursor": "#dc8a78",
  "selection": "#ccd0da",
  "sidebar": "#e6e9ef",
  "card": "#dce0e8",
  "accent": "#8839ef",
  "palette": [
   "#5c5f77",
   "#d20f39",
   "#40a02b",
   "#df8e1d",
   "#1e66f5",
   "#ea76cb",
   "#179299",
   "#acb0be",
   "#6c6f85",
   "#d20f39",
   "#40a02b",
   "#df8e1d",
   "#1e66f5",
   "#ea76cb",
   "#179299",
   "#bcc0cc"
  ]
 },
 "gruvbox-light": {
  "name": "Gruvbox Light",
  "dark": false,
  "bg": "#fbf1c7",
  "fg": "#3c3836",
  "cursor": "#3c3836",
  "selection": "#d5c4a1",
  "sidebar": "#f2e5bc",
  "card": "#ebdbb2",
  "accent": "#af3a03",
  "palette": [
   "#fbf1c7",
   "#cc241d",
   "#98971a",
   "#d79921",
   "#458588",
   "#b16286",
   "#689d6a",
   "#7c6f64",
   "#928374",
   "#9d0006",
   "#79740e",
   "#b57614",
   "#076678",
   "#8f3f71",
   "#427b58",
   "#3c3836"
  ]
 },
 "github-light": {
  "name": "GitHub Light",
  "dark": false,
  "bg": "#ffffff",
  "fg": "#1f2328",
  "cursor": "#0969da",
  "selection": "#ddf4ff",
  "sidebar": "#f6f8fa",
  "card": "#eaeef2",
  "accent": "#0969da",
  "palette": [
   "#24292f",
   "#cf222e",
   "#116329",
   "#4d2d00",
   "#0969da",
   "#8250df",
   "#1b7c83",
   "#6e7781",
   "#57606a",
   "#a40e26",
   "#1a7f37",
   "#633c01",
   "#218bff",
   "#a475f9",
   "#3192aa",
   "#8c959f"
  ]
 },
 "one-light": {
  "name": "One Light",
  "dark": false,
  "bg": "#fafafa",
  "fg": "#383a42",
  "cursor": "#526fff",
  "selection": "#e5e5e6",
  "sidebar": "#f0f0f1",
  "card": "#e5e5e6",
  "accent": "#4078f2",
  "palette": [
   "#383a42",
   "#e45649",
   "#50a14f",
   "#c18401",
   "#0184bc",
   "#a626a4",
   "#0997b3",
   "#a0a1a7",
   "#4f525e",
   "#e45649",
   "#50a14f",
   "#c18401",
   "#4078f2",
   "#a626a4",
   "#0997b3",
   "#696c77"
  ]
 },
 "tokyo-night-day": {
  "name": "Tokyo Night Day",
  "dark": false,
  "bg": "#e1e2e7",
  "fg": "#3760bf",
  "cursor": "#3760bf",
  "selection": "#b7c1e3",
  "sidebar": "#d0d5e3",
  "card": "#c4c8da",
  "accent": "#2e7de9",
  "palette": [
   "#e9e9ed",
   "#f52a65",
   "#587539",
   "#8c6c3e",
   "#2e7de9",
   "#9854f1",
   "#007197",
   "#6172b0",
   "#a1a6c5",
   "#f52a65",
   "#587539",
   "#8c6c3e",
   "#2e7de9",
   "#9854f1",
   "#007197",
   "#3760bf"
  ]
 },
 "rose-pine-dawn": {
  "name": "Rosé Pine Dawn",
  "dark": false,
  "bg": "#faf4ed",
  "fg": "#575279",
  "cursor": "#575279",
  "selection": "#dfdad9",
  "sidebar": "#f2e9e1",
  "card": "#fffaf3",
  "accent": "#286983",
  "palette": [
   "#f2e9e1",
   "#b4637a",
   "#286983",
   "#ea9d34",
   "#56949f",
   "#907aa9",
   "#d7827e",
   "#575279",
   "#9893a5",
   "#b4637a",
   "#286983",
   "#ea9d34",
   "#56949f",
   "#907aa9",
   "#d7827e",
   "#575279"
  ]
 },
 "everforest-light": {
  "name": "Everforest Light",
  "dark": false,
  "bg": "#fdf6e3",
  "fg": "#5c6a72",
  "cursor": "#5c6a72",
  "selection": "#e6e2cc",
  "sidebar": "#f4f0d9",
  "card": "#efebd4",
  "accent": "#2a7aa5",
  "palette": [
   "#5c6a72",
   "#f85552",
   "#8da101",
   "#dfa000",
   "#3a94c5",
   "#df69ba",
   "#35a77c",
   "#a6b0a0",
   "#829181",
   "#f85552",
   "#8da101",
   "#dfa000",
   "#3a94c5",
   "#df69ba",
   "#35a77c",
   "#5c6a72"
  ]
 }
};
const SVG_ICONS = {
 "folder": "<path d=\"M3 6.5h6.5l2 2H21V19H3z\"/>",
 "ssh": "<rect x=\"3\" y=\"4.5\" width=\"18\" height=\"15\" rx=\"1.5\"/><path d=\"M7 9.5l3 2.5-3 2.5M12.5 15H17\"/>",
 "rdp": "<rect x=\"3\" y=\"4.5\" width=\"18\" height=\"11.5\" rx=\"1\"/><path d=\"M12 16v3.5M8 19.5h8\"/>",
 "vnc": "<rect x=\"3\" y=\"4.5\" width=\"18\" height=\"11.5\" rx=\"1\"/><path d=\"M12 16v3.5M8 19.5h8M8 8l2.5 5L13 8M15.5 8v5\"/>",
 "sftp": "<path d=\"M3 6.5h6.5l2 2H21V19H3z\"/><path d=\"M9.5 16.5v-5M7.5 13.5l2-2 2 2M14.5 11.5v5M12.5 14.5l2 2 2-2\"/>",
 "web": "<rect x=\"3\" y=\"4.5\" width=\"18\" height=\"15\" rx=\"1.5\"/><path d=\"M3 8.5h18M6 6.5h.01M8.5 6.5h.01M9 14h6M12 11v6\"/>",
 "shell": "<path d=\"M4.5 7l5 5-5 5M11.5 17.5h8\"/>",
 "teamviewer": "<circle cx=\"12\" cy=\"12\" r=\"8.5\"/><path d=\"M6.5 12h11M6.5 12l2.5-2.5M6.5 12l2.5 2.5M17.5 12L15 9.5M17.5 12L15 14.5\"/>",
 "server": "<rect x=\"3.5\" y=\"4.5\" width=\"17\" height=\"6.5\" rx=\"1\"/><rect x=\"3.5\" y=\"13\" width=\"17\" height=\"6.5\" rx=\"1\"/><path d=\"M7 7.75h.01M7 16.25h.01M11 7.75h6M11 16.25h6\"/>",
 "cloud": "<path d=\"M7 18.5h10.5a3.5 3.5 0 0 0 .3-7A5.5 5.5 0 0 0 7.2 10 4.25 4.25 0 0 0 7 18.5z\"/>",
 "database": "<ellipse cx=\"12\" cy=\"6\" rx=\"7\" ry=\"2.5\"/><path d=\"M5 6v12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V6M5 12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5\"/>",
 "globe": "<circle cx=\"12\" cy=\"12\" r=\"8.5\"/><path d=\"M3.5 12h17M12 3.5c2.5 2.6 3.5 5.4 3.5 8.5s-1 5.9-3.5 8.5M12 3.5C9.5 6.1 8.5 8.9 8.5 12s1 5.9 3.5 8.5\"/>",
 "network": "<rect x=\"3.5\" y=\"15\" width=\"17\" height=\"5\" rx=\"1\"/><path d=\"M7 17.5h.01M10 17.5h.01M12 15v-4.5M12 10.5V7M7.5 7h9M7.5 4v3M16.5 4v3\"/>",
 "shield": "<path d=\"M12 3.5L5 6v5.5c0 4.2 2.9 7.6 7 9 4.1-1.4 7-4.8 7-9V6z\"/>",
 "laptop": "<rect x=\"5\" y=\"5\" width=\"14\" height=\"10\" rx=\"1\"/><path d=\"M3 18.5h18\"/>",
 "home": "<path d=\"M4 11l8-6.5 8 6.5M6 9.5V19.5h12V9.5M10 19.5v-5h4v5\"/>",
 "building": "<rect x=\"5\" y=\"3.5\" width=\"14\" height=\"17\" rx=\".5\"/><path d=\"M9 7.5h.01M15 7.5h.01M9 11h.01M15 11h.01M9 14.5h.01M15 14.5h.01M10.5 20.5v-3h3v3\"/>",
 "box": "<path d=\"M12 3.5l8 4v9l-8 4-8-4v-9z\"/><path d=\"M4 7.5l8 4 8-4M12 11.5v9\"/>",
 "printer": "<path d=\"M7 9V3.5h10V9\"/><rect x=\"3.5\" y=\"9\" width=\"17\" height=\"7.5\" rx=\"1\"/><path d=\"M7 13.5h10v7H7z\"/>",
 "star": "<path d=\"M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z\"/>",
 "key": "<circle cx=\"8\" cy=\"15\" r=\"3.75\"/><path d=\"M10.7 12.3L19 4M16 7l2.5 2.5M13.5 9.5l2 2\"/>"
};
const ICON_CHOICES = [
 [
  "server",
  "Server"
 ],
 [
  "ssh",
  "Terminal"
 ],
 [
  "rdp",
  "Bildschirm"
 ],
 [
  "laptop",
  "Laptop"
 ],
 [
  "database",
  "Datenbank"
 ],
 [
  "cloud",
  "Cloud"
 ],
 [
  "globe",
  "Web"
 ],
 [
  "network",
  "Netzwerk"
 ],
 [
  "shield",
  "Firewall"
 ],
 [
  "box",
  "Container"
 ],
 [
  "printer",
  "Drucker"
 ],
 [
  "home",
  "Zuhause"
 ],
 [
  "building",
  "Firma"
 ],
 [
  "folder",
  "Ordner"
 ],
 [
  "star",
  "Favorit"
 ],
 [
  "key",
  "Schlüssel"
 ]
];
const COLOR_CHOICES = [
 [
  "#e5484d",
  "Rot"
 ],
 [
  "#f76b15",
  "Orange"
 ],
 [
  "#ffc53d",
  "Gelb"
 ],
 [
  "#46a758",
  "Grün"
 ],
 [
  "#12a594",
  "Türkis"
 ],
 [
  "#0090ff",
  "Blau"
 ],
 [
  "#8e4ec6",
  "Lila"
 ],
 [
  "#d6409f",
  "Pink"
 ],
 [
  "#8d8d8d",
  "Grau"
 ]
];
const EXAMPLE_THEME = {
 "name": "Mein Theme",
 "dark": true,
 "bg": "#282a36",
 "fg": "#f8f8f2",
 "cursor": "#f8f8f2",
 "selection": "#44475a",
 "sidebar": "#21222c",
 "card": "#44475a",
 "accent": "#bd93f9",
 "palette": [
  "#21222c",
  "#ff5555",
  "#50fa7b",
  "#f1fa8c",
  "#bd93f9",
  "#ff79c6",
  "#8be9fd",
  "#f8f8f2",
  "#6272a4",
  "#ff6e6e",
  "#69ff94",
  "#ffffa5",
  "#d6acff",
  "#ff92df",
  "#a4ffff",
  "#ffffff"
 ]
};
