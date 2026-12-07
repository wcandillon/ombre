// Objects are passed by reference, as in TypeScript: a function that changes
// the fields of its parameter changes its caller's object. On the GPU, that
// parameter is a pointer.

import { compute, u32, vec2, vec4, type Vec2 } from "@wcandillon/retine";

interface Random {
  seed: u32;
}

interface Particle {
  position: Vec2;
  random: Random;
}

/** Steps the generator: its caller sees the new seed. */
const next = (random: Random) => {
  "use gpu";
  random.seed = random.seed * 1664525 + 1013904223;
  return random.seed >> 16;
};

/** Changes a particle, and the generator inside it, through another function. */
const jitter = (particle: Particle) => {
  "use gpu";
  next(particle.random);
  particle.position.x += 1;
};

/** Swaps the items of a tuple, in place. */
const swap = (pair: [number, number]) => {
  "use gpu";
  const first = pair[0];
  pair[0] = pair[1];
  pair[1] = first;
};

/** A parameter given a new value is the function's own: the caller's does not change. */
const reassigned = (p: Vec2) => {
  "use gpu";
  p = p * 2;
  return p.x;
};

export const pointers = () =>
  compute([1, 1], () => {
    "use gpu";
    const random = { seed: u32(1) };
    const a = next(random);
    const b = next(random);
    const particle = { position: vec2(0, 0), random: { seed: u32(7) } };
    jitter(particle);
    jitter(particle);
    const pair: [number, number] = [1, 2];
    swap(pair);
    const p = vec2(3, 4);
    const doubled = reassigned(p);
    return vec4(
      a === b ? 0 : 1,
      particle.position.x,
      p.x + doubled + pair[0] * 100,
      particle.random.seed === u32(7) ? 0 : 1,
    );
  });
