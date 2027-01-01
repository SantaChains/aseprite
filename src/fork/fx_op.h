// game-fx: pure procedural operators for the fork. Independent of Aseprite
// document types so unit tests run without GUI or document setup. Algorithms
// follow procedural generator concepts studied from Pixel Composer (MIT,
// copyright Tanasart), reimplemented here with deterministic integer hashing
// and pixel-art oriented sampling.
#ifndef FXD_FX_OP_H_INCLUDED
#define FXD_FX_OP_H_INCLUDED

#include <cstdint>
#include <string>
#include <vector>

namespace fxd {

struct Color {
  uint8_t r = 0;
  uint8_t g = 0;
  uint8_t b = 0;
  uint8_t a = 255;
};

bool operator==(const Color& a, const Color& b);
bool operator!=(const Color& a, const Color& b);

using PixelBuf = std::vector<Color>;

// ---------------------------------------------------------------------------
// game-fx (2027-01-01): public color-space API. These are the exact routines
// the quantizer already uses (verified numerically: OkLab white point L=1.0,
// round-trip error 1.7e-6; YIQ round-trip 0.37/255). Exposing them lets Lua /
// MCP retire their own drifting copies. All inputs/outputs are 0..1 doubles
// unless noted; h is in turns [0,1).
// ---------------------------------------------------------------------------
struct Hsv { double h, s, v; };
struct OkLab { double L, a, b; };

double srgbToLinear(double c);
double linearToSrgb(double c);
Hsv rgbToHsv(double r, double g, double b);
Color hsvToRgb(double h, double s, double v, uint8_t a = 255);
OkLab rgbToOkLab(double r, double g, double b);
Color okLabToRgb(double L, double a, double b, uint8_t alpha = 255);
// Rec.709 luma of a Color in 0..1.
double luminance(const Color& c);

// CIE76 Delta E over OkLab (euclidean distance in Lab space).
double deltaEOkLab(const OkLab& x, const OkLab& y);

// Nearest palette entry to (r,g,b) by Delta E in the given space, skipping
// `skip` (pass -1 for none). Ties resolve to the lowest index. Returns -1 when
// every index is skipped or the palette is empty.
enum class MatchSpace { Rgb, OkLab, Yiq };
int nearestColor(const std::vector<Color>& palette, const Color& c,
                 MatchSpace space = MatchSpace::OkLab, int skip = -1);

// ---------------------------------------------------------------------------
// game-fx (2027-01-01): palette sort + pixel remap kernels. Pure functions on
// raw buffers so the doc layer (fx_lua) can walk image rows without copying
// through a PixelBuf. All index parameters are 0-based unless noted.
// ---------------------------------------------------------------------------

enum class PaletteSortKey { Lightness, Hue, Saturation, Luminance, Rgb };

// Stable sort permutation: out[newIndex] = oldIndex (0-based). Ties keep the
// original palette order regardless of `reverse` (only the key order flips).
// Keys match the MCP sort_palette criteria: Lightness = HSL (max+min)/2,
// Hue = HSV hue in turns, Saturation = HSL (mx-mn)/(2-|2L-1|), Luminance =
// Rec.709, Rgb = packed r*65536+g*256+b.
std::vector<int> paletteSortPermutation(const std::vector<Color>& palette,
                                        PaletteSortKey key, bool reverse);

// In-place remap of `count` INDEXED pixel bytes through lut[old] (lut[old] < 0
// keeps the original value). Returns the number of pixels whose value changed.
int remapIndexedLUT(uint8_t* pixels, size_t count, const int* lut);

// In-place remap of `count` RGBA pixels: any pixel equal (r,g,b,a) to from[i]
// is overwritten with to[i]; first matching mapping wins; non-matching pixels
// are untouched. Returns the number of changed pixels.
int remapColorsExact(uint8_t* rgba, size_t count,
                     const Color* from, const Color* to, size_t n);

// Deterministic integer hash, stable across compilers and platforms.
uint32_t hashU32(uint32_t seed, int32_t a, int32_t b, uint32_t salt = 0);
double hash01(uint32_t seed, int32_t a, int32_t b, uint32_t salt = 0);

enum class NoiseBlend { Add, Max, Min, Mul };

struct NoiseParams {
  int width = 64;
  int height = 64;
  int periodX = 8;
  int periodY = 8;
  uint32_t seed = 1;
  int octaves = 1;
  double gain = 0.5;
  NoiseBlend blend = NoiseBlend::Add;
  double levelInMin = 0.0;
  double levelInMax = 1.0;
  double levelOutMin = 0.0;
  double levelOutMax = 1.0;
  Color colorA{0, 0, 0, 255};
  Color colorB{255, 255, 255, 255};
};

// Seamless periodic gradient fbm mapped onto a canvas of width x height. Every
// octave doubles the integer lattice period so the result tiles exactly.
PixelBuf noiseRgba(const NoiseParams& p);

enum class DisplaceMode { Linear = 0, Vector = 1, Angle = 2, Gradient = 3, Radial = 4, Zoom = 5 };

// Sample-offset convention: output pixel (x, y) reads source coordinate
// (fx, fy) around x+dx. Gradient mode uses central luminance difference
// (gx, gy) over +-1 texel scaled by size*0.25, so a full-range 0..1 linear ramp
// displaces by 0.5*strength along the ramp axis. Zero-delta maps are exact
// identity in every mode for both nearest and bilinear sampling.
struct DisplaceParams {
  DisplaceMode mode = DisplaceMode::Linear;
  double strengthX = 16.0; // pixels, meaning depends on mode
  double strengthY = 16.0; // pixels, used by Linear/Vector/Gradient (Angle/Radial/Zoom use strengthX only)
  double mid = 0.5;
  double angleOffsetDeg = 0.0;
  double centerX = 0.5;
  double centerY = 0.5;
  bool wrap = true;
  bool nearest = true;
};

// Six displacement modes. Returns a new buffer, src and map are read-only.
PixelBuf displaceRgba(const PixelBuf& src, int srcW, int srcH,
                      const PixelBuf& map, int mapW, int mapH,
                      const DisplaceParams& p);

enum class ColorSpace { Rgb, Hsv, Yiq, OkLab };

struct QuantizeParams {
  ColorSpace space = ColorSpace::Rgb;
  int levels = 16;       // default levels for all channels
  int levelsR = 0;       // >0 overrides first channel (L in OKLab, Y in YIQ)
  int levelsG = 0;       // >0 overrides second channel
  int levelsB = 0;       // >0 overrides third channel
  int alphaStep = 0;     // 0 keeps alpha, >=2 quantizes alpha to N steps
  int bayerSize = 4;     // 2, 4 or 8
  double contrast = 0.0; // 0 = full Bayer, 1 = no dither
  bool invert = false;
};

// Ordered Bayer quantization with transition-width control: threshold window
// narrows as contrast rises so exact band values stay pure. Exact OKLab uses
// standard sRGB linearization and Ottosson matrices.
PixelBuf quantizeRgba(const PixelBuf& src, int w, int h, const QuantizeParams& p);

// ---------------------------------------------------------------------------
// game-fx (2027-01-02): gradient map. Maps each pixel's brightness through a
// color ramp (piecewise-linear over sorted stops). The gap this fills: no
// mainstream pixel editor ships a native luminance->ramp op (Pixelorama only
// recently added one; Aseprite relies on a community extension). Competitive
// research 2026-H2, see aseprite-docs/competitor-research.md.
// ---------------------------------------------------------------------------

enum class GradientMapSpace { Luminance, OkLabL, Value };
enum class GradientMapInterp { Rgb, OkLab };
enum class GradientMapAlpha { Keep, Opaque, Multiply };

struct GradientStop {
  double pos = 0.0; // 0..1, ramp position
  Color color{0, 0, 0, 255};
};

struct GradientMapParams {
  GradientMapSpace space = GradientMapSpace::Luminance;
  GradientMapInterp interp = GradientMapInterp::OkLab;
  GradientMapAlpha alphaMode = GradientMapAlpha::Keep;
  double gamma = 1.0;  // input curve exponent, >= 0.01
  bool dither = false; // ordered Bayer pick between adjacent stop colors
  int bayerSize = 4;   // 2, 4 or 8 (used only when dither)
};

// src is straight RGBA. Empty stops -> exact copy of src. One stop -> constant
// color (alpha per alphaMode). Stops are sorted internally (stable, ties keep
// input order, equal positions = hard step). t comes from the chosen space,
// then t^gamma, then the ramp. With dither=true there is NO interpolation:
// each pixel picks one of the two adjacent stop colors via ordered Bayer
// (classic pixel-art gradient-map dithering), so output colors are always
// ramp members.
PixelBuf gradientMapRgba(const PixelBuf& src, int w, int h,
                         const std::vector<GradientStop>& stops,
                         const GradientMapParams& p);

// ---------------------------------------------------------------------------
// game-fx (2026-12-24): pixelate + error diffusion. Pixelate = alpha-weighted
// spatial downscale to an exact gw x gh grid (cells always partition the
// source, no gaps/overlaps). NOTE: keep this file pure ASCII; MSVC under
// codepage 936 misparses UTF-8 comments and swallows lines (C4819).
enum class PixelateAlgorithm { Box, Nearest, KCentroid };

struct PixelateParams {
  int gw = 32;
  int gh = 32;
  PixelateAlgorithm algorithm = PixelateAlgorithm::Box;
  bool alphaWeighted = true; // Box: transparent pixels excluded from the mean
};

PixelBuf pixelateRgba(const PixelBuf& src, int srcW, int srcH, const PixelateParams& p);

enum class DiffusionKernel { FloydSteinberg, JarvisJudiceNinke, Atkinson };

// Error-diffusion dithering to an exact palette. src is straight RGBA;
// error accumulates in widened accumulators so repeated diffusion cannot
// wrap. Alpha channels diffuse too (palette entries carry alpha).
PixelBuf errorDiffuseRgba(const PixelBuf& src, int w, int h,
                          const std::vector<Color>& palette,
                          DiffusionKernel kernel, bool serpentine = true);

// ---------------------------------------------------------------------------
// game-fx (2026-12-25): IntGrid + auto-tile rule engine (LDtk-style
// semantics). src/fork-only hot path; see fx_op_test.cpp for the contract.
// ---------------------------------------------------------------------------

// Semantic integer grid: row-major, 0 = empty/out-of-bounds.
struct IntGrid {
  int w = 0;
  int h = 0;
  std::vector<int> cells;

  int get(int x, int y) const
  {
    if (x < 0 || y < 0 || x >= w || y >= h) return 0;
    return cells[size_t(y) * w + x];
  }
  void set(int x, int y, int v)
  {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    cells[size_t(y) * w + x] = v;
  }
};

// One auto-tile rule. The odd-size square `pattern` is centered on the cell
// being decided; pattern encoding mirrors IntGrid values:
//   0  = wildcard (matches anything)
//   -1  = must be empty (0)
//   n>0 = must equal n
// The pattern CENTER must equal `matchValue` (the value this rule paints).
struct AutoTileRule {
  std::vector<int> pattern;
  int pw = 3;
  int ph = 3;
  int matchValue = 1;         // value the center cell must hold
  int outValue = 1;           // value written when the rule fires
  double chance = 1.0;        // hash01(seed, x, y, ruleId) < chance
  int checker = 0;            // 0 none, 1 (x+y) even, 2 x even, 3 y even
  int modX = 1, modY = 1;     // spatial modulo filter
  int modOffsetX = 0, modOffsetY = 0;
  int groupId = 0;            // rule group (for panel grouping)
};

// Deterministic auto-tiling: rules evaluated in order per cell, first match
// wins and writes outValue. Fully seed-deterministic. If outRuleIndex is
// non-null it receives the index of the matching rule for each cell (-1 if
// none), used by the LDtk exporter to emit `autoLayerTiles[].d = [ruleUid, coordId]`.
std::vector<int> autotileApply(const IntGrid& src,
                               const std::vector<AutoTileRule>& rules,
                               uint32_t seed,
                               std::vector<int>* outRuleIndex = nullptr);

// ---------------------------------------------------------------------------
// game-fx (2027-01-01): export auto-tile rules as Godot 4 TileSet terrain
// peering bits. A 3x3 rule pattern IS a Godot peering-bit pattern:
//   pattern cell 0  (wildcard) -> bit omitted (no constraint)
//   pattern cell -1 (empty)    -> bit = -1 (empty space)
//   pattern cell n>0           -> bit = n - 1 (terrain index, terrain set 0)
// Grid value v>0 maps to terrain v-1 (terrain set 0); a tile's center terrain
// is matchValue - 1; outValue n maps to atlas tile index n - 1 in row-major
// order with `columns` tiles per row.
// Rules that are 3x3 and static export exactly. Per-cell dynamics Godot
// terrains cannot express (chance<1, checker, modX/modY) only add a warning;
// their static bits are still exported. Rules with pw/ph != 3 are skipped
// with a warning. If two rules claim the same outValue with different bit
// patterns the first one wins and a warning is recorded (identical claims
// dedupe silently). Deterministic: tiles are emitted sorted by outValue.
// ---------------------------------------------------------------------------
constexpr int kGodotPeeringUnset = -99; // bit array slot meaning "omitted"

// Peering bit names / order (matches .tres serialization keys).
inline constexpr const char* kGodotPeeringKeys[8] = {
  "top_side", "top_right_corner", "right_side", "bottom_right_corner",
  "bottom_side", "bottom_left_corner", "left_side", "top_left_corner"
};

// Custom data types; the numeric values are Godot's Variant::Type enum ids
// (used verbatim in `custom_data_layer_N/type`).
enum class GodotCustomDataType {
  Bool = 1,
  Int = 2,
  Float = 3,
  String = 4,
  Vector2i = 6,
  Color = 20,
};

// One TileSet custom data layer. `values` maps outValue -> literal. String
// values are raw text and get quoted by the renderer; every other type is a
// raw Resource literal (e.g. "1", "1.5", "true", "Color(1, 0, 0, 1)",
// "Vector2i(1, 2)"). Tiles without an entry fall back to `defaultValue` when
// `hasDefault` is set, otherwise the key is omitted (Godot default).
struct GodotCustomDataLayer {
  std::string name;
  GodotCustomDataType type = GodotCustomDataType::Int;
  std::vector<std::pair<int, std::string>> values;
  bool hasDefault = false;
  std::string defaultValue;
};

struct GodotTerrainOptions {
  std::string texture = "res://tiles.png";
  int tileWidth = 16;
  int tileHeight = 16;
  int columns = 8;
  int margin = 0;
  int separation = 0;
  std::vector<std::string> terrainNames; // index = terrain index (value-1)
  // game-fx (2027-01-01): physics + custom data layers.
  // collision: emit one full-tile quad collision polygon on physics_layer_0
  // for every exported tile: (0,0) (w,0) (w,h) (0,h) in tile-local pixels.
  bool collision = false;
  bool oneWay = false;
  double oneWayMargin = 1.0;
  int collisionLayer = 1; // TileSet physics_layer_0/collision_layer
  int collisionMask = 1;  // TileSet physics_layer_0/collision_mask
  // Per-tile custom data (TileSet custom_data_layer_N + TileData custom_data_N).
  // Layer entries with an empty or duplicate name are dropped with a warning.
  std::vector<GodotCustomDataLayer> customData;
};

struct GodotTerrainTile {
  int outValue = 0;
  int ax = 0, ay = 0; // atlas coords
  int terrain = 0;    // center terrain index (matchValue - 1)
  // Peering bits in .tres order: top, top_right, right, bottom_right,
  // bottom, bottom_left, left, top_left. kGodotPeeringUnset = omitted.
  int bits[8] = { kGodotPeeringUnset, kGodotPeeringUnset, kGodotPeeringUnset,
                  kGodotPeeringUnset, kGodotPeeringUnset, kGodotPeeringUnset,
                  kGodotPeeringUnset, kGodotPeeringUnset };
};

struct GodotTerrainResult {
  std::vector<GodotTerrainTile> tiles;
  std::vector<std::string> warnings;
  std::vector<std::string> terrainNames; // resolved names, index = terrain
  std::vector<GodotCustomDataLayer> customData; // sanitized layers actually written
};

GodotTerrainResult autotileToGodotTerrain(const std::vector<AutoTileRule>& rules,
                                          const GodotTerrainOptions& opts = {});
std::string renderGodotTres(const GodotTerrainResult& r,
                            const GodotTerrainOptions& opts = {});

// ---------------------------------------------------------------------------
// game-fx (2027-01-01): export auto-tile rules as LDtk 1.5.3 auto-layer rules
// (JSON `AutoRuleDef` objects + optional full `.ldtk` project skeleton).
//
// Semantics (verified against LDtk 1.5.3 source: AutoLayerRuleDef.hx matches()):
//   LDtk pattern cell  0          -> no constraint (skip)
//   LDtk pattern cell +n (1..999) -> IntGrid value MUST equal n
//   LDtk pattern cell -n (1..999) -> IntGrid value must NOT equal n   (NOT "empty"!)
//   LDtk pattern cell -1000001    -> MUST be empty (value == 0, AUTO_LAYER_ANYTHING negated)
// So our kernel cells map: 0 -> 0, -1 -> -1000001, n>0 -> n. (LDtk's -1 means
// "not value 1", which is NOT our -1; do not copy raw patterns.)
//
// The kernel's `matchValue` center gate becomes the pattern center cell
// (matchValue>0 -> +matchValue, matchValue==0 -> -1000001). If the input
// pattern center already constrains a different value the rule can never
// fire and is skipped with a warning.
// `outOfBoundsValue` is always 0 so LDtk treats out-of-bounds cells as empty,
// matching IntGrid::get() == 0. `breakOnMatch` is always true (our
// first-match-wins == LDtk "lock the cell for later rules").
// `tileRectsIds` is [[outValue-1]] (LDtk tileId == row-major tileset index).
// checker/modulo: kernel checker 1 ((x+y) even) -> checker "Horizontal",
// xModulo=2; checker 2 (x even) / 3 (y even) -> checker "None", mod 2 on that
// axis; checker combined with explicit modulo cannot be expressed exactly and
// is exported modulo-only with a warning.
// Rules that are not square with size 1/3/5/7, have outValue<=0, unsupported
// pattern values (< -1), or a conflicting center are skipped with a warning.
// ---------------------------------------------------------------------------
constexpr int kLdtkPatternAnything = 1000001;

struct LdtkExportOptions {
  // Rule group (project skeleton only; the rules JSON is a flat array).
  std::string groupName = "Rules";
  int groupUid = 1;
  int firstRuleUid = 1;
  // Emit a complete `.ldtk` 1.5.3 project skeleton (schema-valid) in addition
  // to the rules JSON.
  bool project = false;
  std::string identifier = "AsepriteExport";
  std::string levelIdentifier = "Level_0";
  std::string layerIdentifier = "AutoLayer";
  std::string tilesetIdentifier = "Tiles";
  std::string tilesetRelPath = "tiles.png";
  int gridSize = 16;
  int tilesetUid = 1;
  int layerUid = 2;
  int levelUid = 1;
  int columns = 8; // tileset columns -> tileset pxWid = columns * gridSize
  int rows = 8;
  int levelW = 16, levelH = 16; // level size in cells
  std::vector<int> intGrid;     // optional level IntGrid values (row-major, empty = zeros)
  std::vector<std::string> intGridNames; // optional IntGrid value names for 1..N
};

struct LdtkExportResult {
  std::string rulesJson;   // JSON array of AutoRuleDef objects
  std::string projectJson; // full .ldtk project (only when opts.project)
  int ruleCount = 0;
  std::vector<std::string> warnings;
};

LdtkExportResult autotileToLdtk(const std::vector<AutoTileRule>& rules,
                                const LdtkExportOptions& opts = {});

// ---------------------------------------------------------------------------
// game-fx (2027-01-01): Godot 4 SpriteFrames `.tres` builder. Kernel port of
// the TypeScript `buildGodotTres` (aseprite-mcp-unified/src/core/godot.ts) so
// both implementations emit identical documents:
//   - one AtlasTexture sub-resource per distinct referenced sheet rect (sorted
//     by rect index), ids AtlasTexture_<rectIndex>;
//   - animation speed = 1000 / min(durationMs) fps;
//   - per-frame duration multiplier = durationMs / min(durationMs);
//   - animations in input order, loops preserved as true/false;
//   - load_steps = distinct rects + 2.
// Frame indices are 0-based into `rects` (the Lua binding exposes 1-based).
// Invalid input sets `error` (non-empty) and leaves `tres` empty; the TS
// version throws in the same cases.
// ---------------------------------------------------------------------------
struct GodotRect {
  int x = 0, y = 0, w = 0, h = 0;
};

struct GodotAnimation {
  std::string name;
  std::vector<int> frames;        // 0-based indices into rects
  std::vector<double> durationMs; // parallel to frames, all > 0
  bool loop = true;
};

struct GodotSpriteFramesOptions {
  std::string sheet = "sheet.png"; // res-relative texture file name
  std::vector<GodotRect> rects;
  std::vector<GodotAnimation> animations;
};

struct GodotSpriteFramesResult {
  std::string tres;
  std::string error;
};

GodotSpriteFramesResult buildGodotSpriteFrames(const GodotSpriteFramesOptions& opts);

// Parameter drivers. frame is 0-based, totalFrames >= 1. Both drivers are
// strictly periodic with period totalFrames.
double evalSine(double base, double amplitude, int cycles, double phase,
                int frame, int totalFrames);
double evalPeriodicWiggle(double base, double amplitude, int cycles, uint32_t seed,
                          int frame, int totalFrames);

enum class AnchorMode { Both, Start };

struct CableParams {
  // Note: the Lua binding (fx_lua.cpp Fx_cable) applies its own dynamic
  // defaults (endpoints scaled to width/height), overriding these values.
  int width = 64;
  int height = 64;
  double x0 = 8.0;
  double y0 = 16.0;
  double x1 = 56.0;
  double y1 = 16.0;
  int cables = 1;
  uint32_t seed = 1;
  double spread = 0.0;       // perpendicular endpoint spread in pixels
  double sag = 16.0;         // sag in pixels along gravity direction
  double gravityAngleDeg = 90.0; // screen coords, 90 = down
  AnchorMode anchorMode = AnchorMode::Both;
  double swing = 0.0;        // lateral swing amplitude in pixels
  int cycles = 1;            // integer cycles per totalFrames
  double phase = 0.0;        // base phase in turns [0, 1)
  int segments = 32;
  double thickness = 2.0;
  double thicknessEnd = -1.0; // <0 uses thickness
  Color color{255, 255, 255, 255};
  bool outline = false;
  Color outlineColor{0, 0, 0, 255};
};

// Stateless analytic cable generator: identical for any independent frame,
// seamless over totalFrames. Renders onto a fresh transparent canvas.
PixelBuf cableFrameRgba(const CableParams& p, int frame, int totalFrames);

} // namespace fxd

#endif
