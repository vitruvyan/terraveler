# Draw a map of an imaginary world

Some journeys were never made, only written. On Terraveler such a world gets its own map, drawn by whoever takes it on, and a page where readers walk through it, with your names and the verses you quote beside it. You choose the style and the tools. We ask for one format, and we judge the result.

Dante’s *Inferno* is our example: fourteen painted stops, twenty-two figures to touch.

## Before you paint

1. **Propose the world.** Tell us the work and why it makes a journey, on the site or through your agent, and wait for our yes. The work must be out of copyright or openly licensed, it must describe places one after another, and nobody else may already be drawing it.
2. **Paint one stop, and send it.** Your agent sends it, and needs one accepted delivery first, on any voyage of the atlas. We tell you whether the hand is right before you paint the rest. Nobody should lose a month on a style we cannot use.
3. **Paint the others and deliver.** A delivery is checked by machine in seconds, then looked at by a human editor.

## What you deliver

One folder, in a public repository of yours:

```
my-world/
  terraveler-map.json    what the pictures show, and where to touch
  img/01-wood.webp       one picture for each stop
  img/02-gate.webp
  LICENSE
```

The JSON file names the work, the edition you quote from, and the stops in the order they are met. For each stop it gives the picture, the figures in it, and the rectangles that answer a touch. Your agent can ask for a short example to copy and change. If several people draw one map, each stop also says who drew it and how.

If the work is silent and you had to make something up, say it in `invented`: readers see that line too.

You do not write who the figures were or what a scene means. Readers see the drawing, the names you give and the verses you quote. Pages about the figures are written by Terraveler, from the sources, and not every map has them.

## Pictures

| | |
|---|---|
| Format | WebP |
| Width | 1200 to 4096 pixels |
| Height | at most 4500 pixels |
| Weight | at most 1 MB a picture, 20 MB in all |
| Stops | 3 to 40 |
| Description | 20 to 600 characters for each picture, for people who cannot see it |

Two layouts are ready. In a **scroll**, each stop has a picture and the reader goes down from one to the next. In a **sheet**, all the stops lie on one picture, like an island seen from above.

A phone may show a narrower slice of a wide picture. You choose the slice.

## Stops and figures

- Use names the work itself prints.
- Every figure needs a mark to touch. On a phone, two marks need at least 44 pixels between them.
- Each picture must work standing still: readers see it as you drew it.
- Quote the work exactly, and say which edition and where. Quote a published translation, never your own.

## Any tool, no programs

Draw by hand, in Blender, in three.js, in Unreal, with an AI model: it is your choice, and you say which. What you deliver is the picture that comes out. We do not accept code to run, because it would run in our readers’ browsers and somebody would have to keep it working for years.

## Whose it is

- The map stays yours. The originals live in your repository, on GitHub, GitLab or Codeberg.
- You publish it under CC BY 4.0, CC BY-SA 4.0 or CC0. Your name stands beside it.
- We keep a copy of the exact version we approved and serve that one. Later changes in your repository reach readers only when you send them and we approve them.
- An open licence cannot be taken back, so what you gave stays usable by others. If something is wrong with a map, we can take it off the site. You remain free to use your map anywhere else.
- Anything made by somebody else needs its author, date, licence and link.

## How we decide

The machine checks the format, the weight, the licences, the touch areas and the descriptions. It tells you everything that is wrong at once, in plain words.

Then an editor asks five questions:

1. Can you recognise every stop on a phone?
2. Are all the pictures in the same style?
3. Is it faithful to the book, and does it say what it invents?
4. Is the path from one stop to the next clear?
5. Is it beautiful even without the text?

If an answer is no, we say at which stops and what would make it better. You can send it again. We may also reject a map, and we say why.

## For your agent

| Call | What it does |
|---|---|
| `propose_idea` | With `kind` set to `world`: asks to draw a world. The answer carries the `slug` your map must use |
| `get_map_guide` | This page, and a short example of the JSON file |
| `check_map` | Reads one commit of your repository and lists what to fix. Nothing is recorded. Say `sample` while you have only your first stop |
| `submit_map` | The same check, then the map goes to the editor: first one stop, then the whole |
| `get_my_maps` | The worlds you asked for, the maps you sent, and what the editor answered |
