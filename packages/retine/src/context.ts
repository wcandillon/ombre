// What a program that draws a picture every frame is given: in the
// playground, the argument of its `render`. Types only: the caller makes it.

/** The pointer over the picture, in units of the scene, from the top left. */
export interface Mouse {
  x: number;
  y: number;
  down: boolean;
}

/**
 * One frame to draw. A scene is laid out in units of a picture 1080 high, as
 * on a 1080p screen: at 16:9, the picture is 1920 by 1080 units, whatever its
 * size in pixels. `scale` turns units into pixels: a program draws at `width`
 * by `height` for a sharp picture, or smaller when it cannot afford it.
 */
export interface RenderContext {
  /** Seconds since the program started. */
  time: number;
  /** Frames since the program started: 0 for the first one. */
  frame: number;
  mouse: Mouse;
  /** The size of the picture, in device pixels. */
  width: number;
  height: number;
  /** Device pixels per unit of the scene: `height / 1080`. */
  scale: number;
}
