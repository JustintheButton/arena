// The page's drawn icons: one colour each (the text's), flat shapes cut apart like a stencil, so they read small. Weapons point right, the way a kill-feed line reads. No DOM until icon() is called.

/** The weapons by id (an event's or a player's `weapon`; missing in a game without the sidearm and the knife: the rifle). */
export const WEAPON_KINDS = ["rifle", "sidearm", "knife"];
export const WEAPON_NAMES = { rifle: "Rifle", sidearm: "Sidearm", knife: "Knife" };

export function weaponKind(id) {
  return WEAPON_KINDS[id ?? 0] ?? "rifle";
}

// name: [width, height, path data (holes by the even-odd rule)]
const SHAPES = {
  rifle: [128, 44, "M2 14L23 12V24L15 25L8 34H2ZM25 11H69V25H25ZM33 5H59V9H33ZM28 27H38L34 41H25ZM47 27H60L65 41L52 43Z"
    + "M71 12H97V23H71ZM90 5H93.5V10H90ZM99 15H117V19.5H99ZM119 13.5H126V21H119Z"],
  sidearm: [64, 44, "M4 8H59V18.5H4ZM6 4H11V6.5H6ZM52 4H55.5V6.5H52ZM8 20.5H51V26H38V34H24.5L21 43H5L11 28ZM27 26V30.5H34V26Z"],
  knife: [96, 30, "M3 11L33 8V21L7 24L3 20ZM35 4H39.5V26H35ZM41.5 8H72L93 18L85 21.5H41.5Z"],
  headshot: [28, 28, "M14 7.2A6.8 6.8 0 1 1 13.99 7.2ZM12.6 0H15.4V5H12.6ZM12.6 23H15.4V28H12.6ZM0 12.6H5V15.4H0ZM23 12.6H28V15.4H23Z"],
  behind: [34, 28, "M1 11H8V5.5L17 14L8 22.5V17H1ZM25.5 1A4.4 4.4 0 1 1 25.49 1ZM20.5 11.5H31.5V27H20.5Z"],
  person: [18, 34, "M9 .8A4.7 4.7 0 1 1 8.99 .8ZM2 12H16L14.4 23.4H3.6ZM3.9 25H8.3V34H3.9ZM9.7 25H14.1V34H9.7Z"],
  health: [26, 26, "M9 2H17V9H24V17H17V24H9V17H2V9H9Z"],
  armor: [26, 28, "M2 2H12V24L2 14.5ZM14 2H24V14.5L14 24Z"],
  smoke: [28, 24, "M9.5 5.6A8.2 8.2 0 1 1 9.49 5.6ZM21 1.5A5.6 5.6 0 1 1 20.99 1.5ZM23.4 14.6A3.7 3.7 0 1 1 23.39 14.6Z"],
  flash: [28, 28, "M14 0L16.6 8.2L23 5L19.8 11.4L28 14L19.8 16.6L23 23L16.6 19.8L14 28L11.4 19.8L5 23L8.2 16.6L0 14L8.2 11.4L5 5L11.4 8.2Z"],
  device: [32, 26, "M10 1H22V6H19V4H13V6H10ZM2 8H30V25H2ZM22 12.8A3.7 3.7 0 1 0 22.01 12.8ZM6 13H14V15.4H6ZM6 18H14V20.4H6Z"],
  defused: [32, 26, "M10 1H22V6H19V4H13V6H10ZM2 8H30V25H2ZM9 14.6L6.8 16.8L13 23L25 11.6L22.8 9.4L13 18.6Z"],
};
const SVG = "http://www.w3.org/2000/svg";

/** An icon as an <svg>, decorative unless `label` says what it is (read out, and shown on hover). */
export function icon(name, label = "") {
  const [width, height, d] = SHAPES[name];
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("class", `icon icon-${name}`);
  svg.style.aspectRatio = `${width} / ${height}`;
  if (label) {
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", label);
    const title = document.createElementNS(SVG, "title");
    title.textContent = label;
    svg.append(title);
  } else {
    svg.setAttribute("aria-hidden", "true");
  }
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", d);
  path.setAttribute("fill-rule", "evenodd");
  svg.append(path);
  return svg;
}
