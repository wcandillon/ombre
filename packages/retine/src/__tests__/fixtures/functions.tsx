// A function of the module used as a value: one more kind of the function
// type it is used as, that captured nothing. WGSL has no function pointers;
// a closure is a kind and a switch on it.

import { compute, length, vec4, type Vec2 } from "@wcandillon/retine";
type Shape = (p: Vec2) => number;
const unit = (p: Vec2) => {
  "use gpu";
  return length(p) - 1;
};
const circle = ({ r }: { r: number }): Shape => (p) => {
  "use gpu";
  return length(p) - r;
};
export const cpu = (s: Shape) =>
  compute([2, 1], (cell) => {
    "use gpu";
    return vec4(s(cell));
  });
export const both = () => [cpu(unit), cpu(circle({ r: 2 }))];
export const gpu = () =>
  compute([2, 1], (cell) => {
    "use gpu";
    const s: Shape = unit;
    return vec4(s(cell));
  });
