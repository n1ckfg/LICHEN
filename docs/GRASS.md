# GRASS Language Reference

GRASS (GRAphics Symbiosis System) is the interactive graphics and live-coding language built into LICHEN's GRASS module.

## Language Basics

- **Screen & Coordinates:** 320 × 201 pixels with `(0, 0)` at the center (`X` from `-160` to `159`, `Y` from `-100` to `100`, with `+Y` pointing up). `CENTER x, y` shifts the origin.
- **Colors & Colormodes:** Each pixel holds a 2-bit color index (`0`–`3`) mapped through a 256-color palette (left palette `$L0`–`$L3`, right palette `$R0`–`$R3`, split at column `$HB`). A `colormode` (`0`–`15`) combines an operation and a color index (`operation * 4 + color`):
  - `0`–`3`: **PLOP** (overwrite with color `0`–`3`)
  - `4`–`7`: **XOR** with color `0`–`3` (drawing the same shape twice erases it)
  - `8`–`11`: **OR** with color `0`–`3`
  - `12`–`15`: **AND** with color `0`–`3`
- **Variables:** Names starting with an uppercase letter are global; names starting with a lowercase letter are local to the current macro invocation. Names starting with `$` are device variables. Names may contain `$` after the first character. An unset variable reads as `0`.
- **Strings & Macros:** Strings are written in `"..."`, `'...'`, `[...]`, or `{...}` (brackets and braces may nest and span multiple lines). A macro is a global variable holding a string of GRASS lines, e.g. `SQUARE=[BOX 0,0,40,40,3]`.
- **Running Macros:**
  - `NAME` — runs in the middleground (several lines per frame according to the Speed parameter), holding the prompt until it finishes or is stopped.
  - `NAME.B` — runs continuously in the background, sharing lines per frame round-robin with other `.B` macros while no middleground macro is active.
  - `NAME.F` — runs in the foreground once per frame (or every `TIMEOUT n` frames).
  - Calling a macro inside an expression (`NAME(a, b)`) or from another macro runs it inline and returns its `RETURN` value.
- **Labels & Comments:** A line in a macro may begin with a label starting with a digit (e.g. `1UP BOX 0,0,20,20,3`). A line starting with `.` is a comment, and `;.` (with optional spaces between `;` and `.`) starts an end-of-line comment. Quotes or brackets inside comments are ignored.
- **Abbreviations:** Command, macro, and array names may be abbreviated to an unambiguous prefix (down to each command's minimum length). Setting `$AB=1` requires full command names.
- **Terminology:** A *sprite* (also called a *snap*) is a rectangular region of the screen captured with `SNAP` and drawn with `DISPLAY`.

## Commands

**ABS `value`**<br>
Return the absolute value of `value`.<br>

**ANYARGS**<br>
Return `1` if the current macro still has unread arguments, or `0` otherwise. Works as a bare name in an expression (`IF ANYARGS,SKIP 2`). Minimum abbreviation `ANY`.<br>

**ARCSIN `value`**, **ARCCOS `value`**, **ARCTAN `value`**<br>
Return the angle whose sine, cosine, or tangent is `value`, in degrees (or radians when `$RD` is `1`). `ARCSIN` and `ARCCOS` require `value` to be between `-1` and `1` and raise an error otherwise. `ARCTAN` is equivalent to `ATAN`. Minimum abbreviations `ARCS`, `ARCC`, `ARCT`.<br>

**ARRAY `name, size, [size2]`**<br>
Create a 1D or 2D numeric array with the specified dimensions. In a 2D array, `size` and `size2` are rows and columns.<br>

**ARRDIM `(array, n)`**<br>
Return the size of `array`'s dimension `n` (counting from `0`), or `0` if it has no such dimension: after `ARRAY FOO,200,10`, `ARRDIM(FOO,0)` is `200`, `ARRDIM(FOO,1)` is `10`, and `ARRDIM(FOO,2)` is `0`. The array's name may be abbreviated. Minimum abbreviation `ARRD`.<br>

**ASC `char`**<br>
Return the numeric character code of the first character of `char`.<br>

**ASCII `num, [num2, ...]`**<br>
Return the string formed by the characters with these codes (like `CHR`, accepting multiple codes). `ASCII.N str` returns the code of the first character (like `ASC`). `ASCII.P num, ...` prints the characters to the terminal. Minimum abbreviation `ASCI`.<br>

**ATAN `value`**<br>
Return the arctangent of `value` (in degrees, or radians when `$RD` is `1`).<br>

**ATAN2 `y, x`**<br>
Return the two-argument arctangent of `y` and `x` (in degrees, or radians when `$RD` is `1`).<br>

**BEEP**<br>
Sound a short tone, if the browser allows audio. Minimum abbreviation `BEE`.<br>

**BOX `xcenter, ycenter, xsize, ysize, [colormode]`**<br>
Draw a filled box centered at (`xcenter`, `ycenter`), `xsize` pixels wide and `ysize` pixels high, using `colormode` (default `3`).<br>

**CENTER `x, y`**<br>
Move the coordinate origin `(0, 0)` to (`x`, `y`) measured from the center of the screen. All drawing coordinates and default modifier centers are measured from it. `CENTER 0,0` restores the center.<br>

**CHR `num`**<br>
Convert a numeric character code to a one-character string.<br>

**CIRCLE `xcenter, ycenter, xradius, [yradius], [colormode]`**<br>
Draw a circle or ellipse centered at (`xcenter`, `ycenter`) with horizontal radius `xradius` and vertical radius `yradius` (defaults to `xradius`). Each pixel of the outline is drawn once, so an XOR circle is complete and closed (keeping `FILL` inside). `CIRCLE.F` draws a filled circle or ellipse.<br>

**CLEAR `[color]`**<br>
Clear the screen to `color` (`0` to `3`, default `0`). `CLEAR.CRT` (abbreviated `CL.C`) clears the terminal instead.<br>

**COMPILE `macro, newname`**<br>
Copy `macro` to `newname`. Macros always run interpreted, so the copy runs identically to the original. Minimum abbreviation `COM`.<br>

**CORNER `xsize, ysize`**<br>
Drawing modifier: mask out the `xsize` by `ysize` rectangle at the lower-right corner of the screen, leaving an L-shaped drawing area. `CORNER 0,0` disables it. Minimum abbreviation `COR`.<br>

**COS `angle`**<br>
Return the cosine of `angle` (in degrees, or radians when `$RD` is `1`).<br>

**DELETE `name`**<br>
Remove the variable, macro, array, or sprite with the specified `name`.<br>

**DISPLAY `name, x, y, [displaymode]`**<br>
Draw a previously captured sprite (`name`) centered at (`x`, `y`) using an optional `displaymode`: `0` plop (default), `1` XOR, `2` OR, `3` AND (`4`, `8`, and `12` also select XOR, OR, and AND). Active drawing modifiers apply to it.<br>

**EDIT `name`**<br>
Open the full-screen editor for macro `name`. Press `ESC` to save and close, or `Ctrl+Q` to cancel.<br>

**ELLIPSE `xcenter, ycenter, xradius, yradius, [colormode], [angle]`**<br>
Draw an ellipse centered at (`xcenter`, `ycenter`) rotated counterclockwise by `angle` (in degrees, or radians when `$RD` is `1`). `ELLIPSE.F` fills it. At multiples of 90° it matches `CIRCLE` pixel for pixel; at other angles it is drawn as a many-sided polygon with each pixel plotted once so XOR remains intact. Minimum abbreviation `EL`.<br>

**EXP `value`**<br>
Return *e* raised to the power of `value`.<br>

**FILL `x, y, [colormode], [spacing]`**<br>
Seed-fill the contiguous region of a single color containing (`x`, `y`) using `colormode` (default `3`). Optional pattern switches fill with lines `spacing` pixels apart (default `2`): `.L` horizontal, `.V` vertical, `.D` diagonal, `.N` opposite diagonal, and `.C` crosshatched. Returns `-1` if (`x`, `y`) is off-screen, or `1` otherwise.<br>

**GOTO `label`**<br>
Jump to the specified `label` within the current macro.<br>

**HELP**<br>
List all available commands and a brief syntax summary in the terminal.<br>

**IF `condition, command`**<br>
Run the rest of the line (including any `;`-separated statements) if `condition` is non-zero; otherwise continue to the next line. `IF.N` runs the rest of the line when `condition` is `0` instead (`IF.N FLAG,B=C+D`).<br>

**INPUT `var1, [var2, ...]`**<br>
Read values into variables (or array elements) from macro arguments first, or interactively from the terminal when no arguments remain. A running macro pauses until the user types a line of comma-separated values, then resumes directly from the `INPUT` so statements before it on the same line do not re-run (`PROMPT "AGE?";INPUT AGE` prompts once, and `INPUT A;INPUT B` reads one answer each). A target may use `@` indirection. Switches:
- `INPUT.STR` (or `INPUT.S`) takes the whole line as a single string.
- `INPUT.N` behaves like `INPUT.STR`, except a macro argument written as a bare name passes that name rather than its value (with `TAKE=[INPUT.N n;PRINT n]`, `TAKE FOO` prints `FOO`).
- `INPUT.F` discards any typed-ahead answers and clears `$CH` first.<br>

**INT `value`**<br>
Return the floor integer of `value`.<br>

**KALEIDOSCOPE `n, [xcenter, ycenter]`** (alias **KALIEDOSCOPE**)<br>
Drawing modifier: draw everything `n` times, rotated in equal steps about (`xcenter`, `ycenter`) (defaults to `CENTER`). `KALEIDOSCOPE.C start, n, [xcenter, ycenter]` clips drawing to the single slice starting at angle `start` (in degrees, or radians when `$RD` is `1`) and rotates that slice. `KALEIDOSCOPE 1` disables it. Minimum abbreviation `KA`.<br>

**KILL**<br>
Disable all active drawing modifiers (`MIRROR`, `MULTI`, `KALEIDOSCOPE`, `SPHERE`, `CORNER`, and `PATTERN`). `CENTER` and the origin set by `PATTERN.C` are kept.<br>

**LEN `val`**<br>
Return the length of string `val`.<br>

**LINE `x, y, [colormode], [thickness]`**<br>
Draw a line from the current drawing cursor to (`x`, `y`) using `colormode` (default `3`), and move the cursor to (`x`, `y`). A `thickness` greater than `1` draws with a round brush of that width, plotting each pixel once.<br>

**LN `value`**<br>
Return the natural logarithm of a positive `value` (same as `LOG`).<br>

**LOG `value`**<br>
Return the natural logarithm of a positive `value`. For base 10, use `LN(x)/LN(10)`.<br>

**LPAD `(str, char, width)`**<br>
Pad `str` on the left with `char` to at least `width` characters, right-aligning text or numbers (`LPAD(A," ",5)`). `LPAD.R` pads on the right, and `LPAD.C` pads on both sides to center it. Strings already at least `width` characters long are returned unchanged.<br>

**MATCH `(bigstring, substring)`**<br>
Return the 0-based starting index of the first occurrence of `substring` in `bigstring`, or `-1` if not found. Case-sensitive. Minimum abbreviation `MAT`.<br>

**MAX `a, b`**<br>
Return the larger of `a` and `b`.<br>

**MIN `a, b`**<br>
Return the smaller of `a` and `b`.<br>

**MIRROR.X**, **MIRROR.Y**, **MIRROR.XY `[xcenter, ycenter]`**<br>
Drawing modifier: reflect all drawing across the vertical line `x = xcenter` (`.X`), the horizontal line `y = ycenter` (`.Y`), or both (`.XY`, four copies). The center defaults to `CENTER`. An XOR pixel that lands on its own reflection is drawn twice and cancels out. Minimum abbreviation `MIR` (`MI` is `MIN`).<br>

**MOVE `x, y`**<br>
Move the drawing cursor to (`x`, `y`) without drawing.<br>

**MULTI `xsize, ysize, [xcenter, ycenter]`**<br>
Drawing modifier: tile all drawing every `xsize` by `ysize` pixels across the screen. Setting one size to `0` repeats along the other axis only; `MULTI` with no arguments or `MULTI 0,0` disables it. Switches: `.X` flips alternate rows across `xcenter`, `.Y` flips alternate columns across `ycenter`, `.H` adds half-tile checkerboard copies, and `MULTI.C colormode, xsize, ysize, ...` draws every repeated copy in `colormode`.<br>

**ONERROR `label`**<br>
Set a one-shot error handler that jumps to `label` within the current macro if an error occurs.<br>

**PATTERN `[array]`**<br>
Drawing modifier: override the colormode of every drawn pixel using a 2D array (`ARRAY PT,xsize,ysize`) tiled across the screen. Element `PT(i,j)` applies `i` pixels right and `j` pixels up from the pattern origin. The array is copied when `PATTERN` is called, so later edits to the array take effect only when `PATTERN` is called again. `PATTERN` with no arguments disables it. `PATTERN.C x, y` sets the pattern origin (default `(0, 0)`). Sprites drawn with `DISPLAY` keep their own colors. Minimum abbreviation `PAT`.<br>

**PI**<br>
Return the constant π. Works as a bare name in an expression (`X=PI`).<br>

**POINT `x, y, [colormode]`**<br>
Read or draw a pixel at (`x`, `y`). Without `colormode`, returns the 2-bit color index (`0`–`3`) at (`x`, `y`). With `colormode`, plots the pixel. Minimum abbreviation `POI`.<br>

**POLYGON `array, colormode, xcenter, ycenter, [xscale, yscale], [angle]`**<br>
Connect the points of an `N` × `2` array in order (`x` in `(i,0)`, `y` in `(i,1)`), closing the last point back to the first, centered at (`xcenter`, `ycenter`). Points are scaled by `xscale`, `yscale` and rotated counterclockwise by `angle` (in degrees, or radians when `$RD` is `1`). One optional trailing argument is `angle`; two are `xscale, yscale`; three are `xscale, yscale, angle`. `POLYGON.F` fills the polygon using the even-odd rule. Minimum abbreviation `POL`.<br>

**POW `base, exponent`**, **POWER `base, exponent`**<br>
Return `base` raised to the power of `exponent`. Minimum abbreviations `PO`, `POWE`.<br>

**PRINT `expr1, [expr2, ...]`**<br>
Print values to the terminal separated by spaces, followed by a newline. `PRINT.S` omits spaces between values, and `PRINT.N` omits both spaces and the trailing newline. Numbers display with up to 6 significant digits (`100/3` prints `33.3333`, and very large or small values use scientific notation such as `1.23457e+06`). Whole numbers print without decimals. Saving a workspace preserves full precision.<br>

**PROMPT `"text", [expr...]`**<br>
Print arguments to the terminal without a trailing newline (suppressed automatically when the current macro still has unread arguments).<br>

**RBOX `xcenter, ycenter, xsize, ysize, angle, [colormode], [width]`**<br>
Draw the outline of a box rotated counterclockwise by `angle` (in degrees, or radians when `$RD` is `1`), with stroke `width` (default `1`). Note that `angle` precedes `colormode`. `RBOX.F` draws a filled rotated box (matching `BOX` at angle `0`). A non-positive size draws nothing and returns `-1`. Minimum abbreviation `RB`.<br>

**REPLACE `(bigstring, substring, replacement)`**<br>
Return `bigstring` with every occurrence of `substring` replaced by `replacement`. `REPLACE.O` replaces only the first occurrence. Minimum abbreviation `REP`.<br>

**RETURN `[value]`**<br>
Exit the current macro, optionally returning `value` (default `0`).<br>

**RND `n`**<br>
Return a random integer from `0` to `n - 1`.<br>

**SGN `value`**<br>
Return the sign of `value` (`-1` for negative, `0` for zero, `1` for positive).<br>

**SIN `angle`**<br>
Return the sine of `angle` (in degrees, or radians when `$RD` is `1`).<br>

**SKIP `n`**<br>
Jump `n` lines relative to the current line in a macro (negative jumps backward, positive forward, `0` repeats the same line).<br>

**SNAP `name, x, y, xsize, ysize`**<br>
Capture the `xsize` by `ysize` region centered at (`x`, `y`) as a sprite stored under `name`. Drawing it with `DISPLAY` at the same coordinates places it back in the exact same position.<br>

**SPHERE `xcenter, ycenter, radius`**<br>
Drawing modifier: project the screen onto a front-facing sphere of `radius` centered at (`xcenter`, `ycenter`). `radius` `0` disables it. Minimum abbreviation `SPH`.<br>

**SQRT `value`**<br>
Return the square root of a non-negative `value`.<br>

**STOP `name, [name2, ...]`**<br>
Stop the named `.B` and `.F` macros while leaving others running (`Ctrl+C` stops all macros). A macro may stop itself, and names may be abbreviated. Returns the number of stopped tasks. Minimum abbreviation `STO` (`ST` is `STR`).<br>

**STR `num`**<br>
Convert `num` to a string using the same 6-significant-digit formatting as `PRINT`. Concatenating a number to a string with `&` or `+` formats it the same way.<br>

**STRING `str, index, [code1, code2, ...]`**<br>
Return the character code at 0-based `index` in `str`. When character codes are provided, overwrite characters starting at `index` (up to the string's length) and return the last code written; if `str` is a variable, it is updated in place. An out-of-range index raises an error. Minimum abbreviation `STRI`.<br>

**SUBSTR `str, begin, end`**<br>
Return the substring of `str` from 0-based index `begin` through `end` inclusive. An `end` past the end of `str` clamps to the end, and `begin > end` returns an empty string. Minimum abbreviation `SUBS`.<br>

**TAN `angle`**<br>
Return the tangent of `angle` (in degrees, or radians when `$RD` is `1`).<br>

**TIMEOUT `n`**<br>
Set the current `.F` (foreground) macro to run once every `n` frames (1/60 second per frame).<br>

**USEMAP**<br>
List all user-defined global variables and macros in the workspace.<br>

**VAL `str`**<br>
Convert a string to a number (returns `0` if not numeric).<br>

**WAIT `n`**<br>
Pause the current scheduled macro for `n` frames (1/60 second per frame).<br>

**WHATSIS `name`**<br>
Return a numeric type code for `name`: `2` undefined, `4` integer, `6` decimal number, `8` string or macro, `16` array. The name is not abbreviated and is not executed. `WHATSIS.A array` returns the element type of an array (always `6`, since arrays hold general numbers). Minimum abbreviation `WHA`.<br>

**WHILE `condition,{ lines }ENDWHILE`**<br>
Repeat the lines inside `{ ... }` while `condition` is non-zero. The braces may span multiple lines, and `ENDWHILE` must immediately follow the closing brace on the same line. A `WHILE` at the start of a macro line (or typed at the prompt) runs one iteration per line turn so `.B`/`.F` macros continue running and Stop/`Ctrl+C` can interrupt it. A `WHILE` after `;` or `IF`, or nested inside another `WHILE`, runs to completion in place (erroring after 100,000 iterations). `GOTO` or `SKIP` inside the block exits the loop.<br>

## Operators & Syntax

- **Assignment:** `=` (or `:`) assigns a value inside any expression (`PRINT A=10%100`, `BOX X=X+20,0,18,18,3`, `IF (N=N+1)<10`).
- **Arithmetic & String:** `+`, `-`, `*`, `/`, `\` (integer modulo), `%` (random number between `a` and `b`), `&` (string concatenation; `+` also concatenates when either operand is a string).
- **Comparison:** `==` (equal), `#`, `<>`, or `!=` (not equal), `<`, `>`, `<=` or `=<`, `>=` or `=>`.
- **Logic:** `AND` or `&&`, `OR` or `||`, `NOT`.
- **Unary Operators:**
  - `-value`: arithmetic negation.
  - `!value`: absolute value, at the same precedence as unary minus (`!-5` is `5`, `1+!-2*3` is `7`).
  - `?name`: evaluates `name` (pass-by-value marker).
  - `++name`, `--name`: increment or decrement a numeric variable by `1` and return its new value (`++B`, `IF (++K)<58,SKIP -1`, `PRINT ++A+7` is `(++A)+7`). Signs must touch the name directly (`9--A` is `9 - (-A)`).
  - `@name`: indirection — refers to the variable or array element named by the string value of `name`. With `TOM=12;SAM="TOM"`, `PRINT @SAM` prints `12` and `@SAM=7` sets `TOM`. Works with array elements (`@(ANAME&"("&1&")")`) and name-taking commands (`ARRAY @ANAME,n`, `DISPLAY @P,0,0`, `INPUT @V`, `STOP @M`). Binds tighter than all other operators (`@SAM+1` is `(@SAM)+1`).
- **Whitespace & Parentheses:** A space before a unary minus starts a command argument (`SKIP -4`, `LINE -X,-Y,1`), whereas `SKIP-4` is subtraction. A command name followed by a space and an argument nests a call inside an expression (`PRINT PRINT 10`). Command arguments may also be wrapped in parentheses (`PRINT(10,20,30)`). Decimals may omit the leading zero (`.5`, `B=B+.02`).
- **Error Checking:** Unknown operator characters (`|`, `^`, `~`), unknown command switches (`BOX.F`, `PRINT.Q`), calling an undefined function with parentheses (`COSH(1)`), and assigning to an element of a non-array (`X(1)=5` before `ARRAY X,...`) all raise errors.

## Drawing Modifiers

`MIRROR`, `MULTI`, `KALEIDOSCOPE`, `SPHERE`, `CORNER`, and `PATTERN` transform every pixel drawn by `BOX`, `LINE`, `POINT`, `CIRCLE`, `ELLIPSE`, `RBOX`, `POLYGON`, `FILL`, and `DISPLAY` (`CLEAR` writes directly to screen memory).

Modifiers stack in the order they are activated, with each newly added modifier applied before earlier ones — for example, `MIRROR.X` followed by `MULTI 80,0` tiles both the original drawing and its reflection across the screen. Re-configuring a modifier that is already active updates its parameters in place. `KILL` removes all active modifiers.

## Device Variables

- **`$X1`, `$Y1`, `$T1`, `$K1`**: Joystick 1 axes (`-1`, `0`, or `1` from arrow keys), trigger (`0` or `1` from mouse button), and knob (`-128` to `127` from horizontal mouse position) while fullscreened.
- **`$L0`–`$L3`, `$R0`–`$R3`, `$HB`**: Left and right 4-color palette slots (values `0`–`255`) and the horizontal split boundary between them in 8-pixel columns (`0`–`40`, default `40` for all left colors).
- **`$HR`, `$MN`, `$SC`**: System clock hours, minutes, and seconds. Assigning to any of them adjusts the clock offset.
- **`$Z0`–`$Z9`**: Countdown timers. Each positive timer decrements by `1` every frame (60 per second) down to `0`, even when macros are paused.
- **`$TK`**: Frame counter incremented once per frame since the session started.
- **`$CH`**: Character code of the last key pressed while fullscreened.
- **`$RD`**: Angle unit mode: `0` for degrees (default), `1` for radians.
- **`$AB`**: Abbreviation mode: `0` allows command abbreviations (default), `1` requires full command names so short prefixes reach macros instead.
