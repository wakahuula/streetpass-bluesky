// The extension icon: two hands in a high five on a cookie in the brand color.
// Built as SVG, rendered to PNG at build time.

import { Resvg } from "@resvg/resvg-js";
import { cookiePoints } from "./shape.ts";

export const BRAND = "#446ccf";
// Toolbar icon while the current page shows nobody.
export const INACTIVE = "#7d808e";

// The hand behind is tinted, so the two stay apart at small sizes.
const TINT: Record<string, string> = { [BRAND]: "#b9caff", [INACTIVE]: "#d3d5de" };

const FINGER = 6.6;

function line(x1: number, y1: number, x2: number, y2: number, width: number, color: string): string {
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${width}" stroke-linecap="round"/>`;
}

// One open hand with its forearm, thumb on the left, fingers pointing up.
// `grow` widens every part, which cuts a gap around the hand in front.
function hand(color: string, grow = 0): string {
  const width = FINGER + grow;
  return [
    line(-10.5, -14, -13, -31, width, color), // index
    line(-3.5, -16, -4.3, -37, width, color), // middle
    line(3.5, -16, 4.3, -36, width, color), // ring
    line(10.5, -14, 12.5, -29, width, color), // pinky
    `<path d="M-13.8 -15H13.8V-4C13.8 6 9.5 8 9.5 18V60H-9.5V18C-9.5 8 -13.8 6 -13.8 -4Z" fill="${color}" stroke="${color}" stroke-width="${grow}" stroke-linejoin="round"/>`,
    `<path d="M-9 4Q-18.5 -2 -21.5 -13" fill="none" stroke="${color}" stroke-width="${width + 1}" stroke-linecap="round"/>`,
  ].join("");
}

// `small` is for 32px and below: larger hands, without the lines above them.
export function iconSvg(color = BRAND, small = false): string {
  const cookie = cookiePoints();
  const [scale, offset, wrist] = small ? [1.18, 16, 66] : [1, 14.5, 66];
  const left = `translate(${50 - offset} ${wrist}) rotate(18) scale(${scale})`;
  const right = `translate(${50 + offset} ${wrist}) rotate(-18) scale(${-scale} ${scale})`;
  const clap = [line(50, 9, 50, 15, 4.5, "#fff"), line(35, 12, 38, 17.5, 4.5, "#fff"), line(65, 12, 62, 17.5, 4.5, "#fff")];
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">`,
    // Slightly smaller than the cookie, so a rim stays where the arms end.
    `<clipPath id="cookie"><polygon points="${cookie}" transform="translate(50 50) scale(0.92) translate(-50 -50)"/></clipPath>`,
    `<polygon points="${cookie}" fill="${color}"/>`,
    `<g clip-path="url(#cookie)">`,
    `<g transform="${right}">${hand(TINT[color] ?? "#fff")}</g>`,
    `<g transform="${left}">${hand(color, 6)}</g>`,
    `<g transform="${left}">${hand("#fff")}</g>`,
    `</g>`,
    ...(small ? [] : clap),
    `</svg>\n`,
  ].join("");
}

export function iconPng(size: number, color = BRAND): Buffer {
  const svg = iconSvg(color, size <= 32);
  return new Resvg(svg, { fitTo: { mode: "width", value: size } }).render().asPng();
}
