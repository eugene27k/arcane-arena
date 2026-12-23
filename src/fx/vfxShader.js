import * as THREE from 'three';
import { worldLight } from '../world/lightVolume.js';
import { noiseVolume } from './noiseVolume.js';

// Every flare, puff, spark and scar in the game is a quad of this one material,
// drawn together in one call. What a quad is depends on its kind:
//
//   stands facing the eye    spark flame smoke blast orb ring bar
//   stands along a vector    spark (when it is moving) shaft portal
//   lies on the floor        pool shock scorch frost sigil reticle
//   lies in the cut          slash
//
// Colour goes out premultiplied, so one blend mode covers light that only adds
// and smoke that only hides, and a fireball can be both at once.
export const KIND = {
  spark: 0, flame: 1, smoke: 2, blast: 3, orb: 4, shaft: 5, portal: 6, ring: 7, bar: 8,
  pool: 10, shock: 11, scorch: 12, frost: 13, sigil: 14, reticle: 15, slash: 16,
};
export const ON_FLOOR = 10;
const BAR = '0.105';        // a bar's height for its length

const VERT = /* glsl */`
  attribute vec4 iPlace;   // centre, half size
  attribute vec4 iAlong;   // the vector it stands along (x: turn, on the floor), kind
  attribute vec4 iColor;   // linear, may run past one; strength
  attribute vec4 iArgs;    // age 0..1, seed, and two the kind decides
  varying vec2 vQ; varying vec3 vW; varying vec4 vC, vD; varying vec2 vK;
  void main() {
    vec2 q = position.xy; vec3 c = iPlace.xyz; float s = iPlace.w, k = iAlong.w;
    vQ = q; vC = iColor; vD = iArgs; vK = vec2( k, s );
    vec3 w, eye = normalize( cameraPosition - c );
    if ( k > ${(ON_FLOOR - 0.5).toFixed(1)} ) {
      float a = iAlong.x, ca = cos( a ), sa = sin( a );
      if ( k > 15.5 ) {
        // a cut is seen from behind the shoulder: its plane is pitched up at the
        // far side and rolled with the swing, or it would be a line
        vec3 across = vec3( ca, iAlong.z, -sa ), ahead = vec3( sa, iAlong.y, ca );
        w = c + ( normalize( across ) * q.x + normalize( ahead ) * q.y ) * s;
      } else {
        w = c + vec3( ca * q.x + sa * q.y, 0.0, ca * q.y - sa * q.x ) * s;
        w += normalize( cameraPosition - w ) * 0.045;     // clear of the stone
      }
    } else {
      float L = length( iAlong.xyz );
      vec3 right = vec3( viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0] ), up = vec3( viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1] );
      if ( k > 7.5 ) {
        // read at a glance from across the hall, and out of the way up close
        s *= clamp( distance( cameraPosition, c ) * 0.12, 0.40, 1.7 );
        w = c + ( right * q.x + up * q.y * ${BAR} ) * s;
      } else if ( L > 1e-4 ) {
        vec3 d = iAlong.xyz / L, side = cross( d, eye ); float sl = length( side );
        // coming straight at the eye there is no along: it is a dot again
        float k1 = smoothstep( 0.05, 0.35, sl );
        side = normalize( mix( right, side / max( sl, 1e-3 ), k1 ) );
        vec3 fwd = normalize( mix( up, d, k1 ) );
        w = c + fwd * q.y * ( s + L * 0.5 * mix( 0.15, 1.0, k1 ) ) + side * q.x * s;
      } else {
        float a = iArgs.z, ca = cos( a ), sa = sin( a );
        w = c + ( right * ( ca * q.x - sa * q.y ) + up * ( sa * q.x + ca * q.y ) ) * s;
      }
    }
    vW = w;
    gl_Position = projectionMatrix * viewMatrix * vec4( w, 1.0 );
  }
`;

const FRAG = /* glsl */`
  precision highp float; precision highp sampler3D;
  uniform sampler3D uNoise, uLvSdf, uLvA;
  uniform vec3 uLvMin, uLvInv; uniform float uLvTime, uLvAmbient;
  varying vec2 vQ; varying vec3 vW; varying vec4 vC, vD; varying vec2 vK;

  float nz( vec3 p ) { return textureLod( uNoise, p, 0.0 ).r; }
  float sdf( vec3 p ) { return textureLod( uLvSdf, ( p - uLvMin ) * uLvInv, 0.0 ).r; }
  mat2 rot( float a ) { float c = cos( a ), s = sin( a ); return mat2( c, s, -s, c ); }
  // What a colour burns like at temperature t: deep and saturated where it is
  // dying, all but white where it is not
  vec3 heat( vec3 c, float t ) {
    c = max( c, vec3( 0.002 ) );
    return pow( c, vec3( 1.55 - 0.7 * t ) ) * ( 0.06 + 3.6 * t * t ) + pow( c, vec3( 0.34 ) ) * pow( t, 6.0 ) * 4.2;
  }
  float line( float d, float w ) { float a = fwidth( d ) * 0.9 + 1e-4; return smoothstep( w + a, w - a, abs( d ) ); }

  // A ring running outward: a hard front, and what it drags behind it
  float shock( float r, vec2 q, float front ) {
    float n = nz( vec3( q * 0.85 + vD.y * 3.0, vD.y * 5.0 + vD.x * 0.2 ) );
    float f = front * ( 0.93 + 0.10 * n ), x = r - f;
    float body = exp( - x * x * 1100.0 ) * 1.2 + pow( smoothstep( f - 0.42, f, r ), 1.6 ) * step( r, f ) * ( 0.05 + 0.55 * n * n );
    return body * smoothstep( 1.0, 0.95, r );
  }
  // One of a few strokes that pass for a letter
  float rune( vec2 p, float id ) {
    float d = 9.0;
    for ( int i = 0; i < 3; i++ ) {
      vec4 h = fract( sin( vec4( 1.7, 3.1, 5.3, 7.9 ) * ( id * 12.9898 + float( i ) * 4.13 ) ) * 43758.5453 );
      vec2 a = ( floor( h.xy * 3.0 ) - 1.0 ) * vec2( 0.32, 0.62 ), b = ( floor( h.zw * 3.0 ) - 1.0 ) * vec2( 0.32, 0.62 );
      if ( i == 0 ) { a = vec2( 0.0, -0.62 ); b = vec2( 0.0, 0.62 ); }
      vec2 e = b - a; float t = clamp( dot( p - a, e ) / max( dot( e, e ), 0.01 ), 0.0, 1.0 );
      d = min( d, length( p - a - e * t ) );
    }
    return d;
  }

  void main() {
    float k = vK.x, s = vK.y, age = vD.x, seed = vD.y;
    vec2 q = vQ; float r2 = dot( q, q ), r = sqrt( r2 );
    vec3 c = vC.rgb; vec4 o = vec4( 0.0 );
    float fade = vC.a;

    if ( k > ${(ON_FLOOR - 0.5).toFixed(1)} ) {
      // ------------------------------------------------ what lies on the floor
      if ( r > 1.0 ) discard;
      if ( k < 13.5 ) {
        // only where there is a floor to lie on. (A circle that is written can
        // hang in the air: that is what is magic about it)
        fade *= smoothstep( 0.22, 0.0, sdf( vW - vec3( 0.0, 0.34, 0.0 ) ) );
        if ( fade < 0.003 ) discard;
      }
      if ( k < 10.5 ) {
        float f = 1.0 - r2;
        o.rgb = c * f * f * f * ( 0.8 + 0.4 * nz( vec3( vW.xz * 0.11, uLvTime * 0.06 ) ) );
      } else if ( k < 11.5 ) {
        o.rgb = c * shock( r, q, vD.z );
      } else if ( k < 12.5 ) {
        // soot thrown out in spokes, still alight in the cracks at first
        vec2 u = q / max( r, 1e-3 );
        float n = nz( vec3( u * 0.62 + seed * 3.0, seed * 7.0 ) ), m = nz( vec3( q * 0.9 + seed * 5.0, 0.3 ) );
        float reach = 0.42 + 0.62 * n * n;
        float soot = smoothstep( reach, reach * 0.30, r + ( m - 0.5 ) * 0.22 );
        float vein = pow( 1.0 - abs( nz( vec3( vW.xz * 0.34, seed ) ) * 2.0 - 1.0 ), 9.0 ) + 0.5 * pow( 1.0 - abs( m * 2.0 - 1.0 ), 12.0 );
        float hot = exp( - age * 7.0 );
        o.rgb = heat( c, clamp( vein * ( 0.35 + hot ), 0.0, 1.0 ) ) * soot * hot * 0.9 + c * soot * hot * hot * 0.5;
        o.a = soot * 0.82;
        o *= 1.0 - smoothstep( 0.55, 1.0, age );
      } else if ( k < 13.5 ) {
        // ferns of ice, growing out as far as vD.z
        float n = nz( vec3( q * 0.7 + seed, seed ) ), g = vD.z * 1.12 - ( n - 0.35 ) * 0.42;
        float cover = smoothstep( g, g - 0.22, r );
        // needles: ridges of noise, each scale bent by the one above it
        float b1 = nz( vec3( vW.xz * 0.16, seed ) ), b2 = nz( vec3( vW.zx * 0.42 + b1 * 0.35, seed + 0.4 ) );
        float a1 = 1.0 - abs( b1 * 2.0 - 1.0 ), a2 = 1.0 - abs( b2 * 2.0 - 1.0 ), a3 = 1.0 - abs( nz( vec3( vW.xz * 1.1 + b2 * 0.5, seed + 0.7 ) ) * 2.0 - 1.0 );
        float fern = pow( a1, 9.0 ) * 0.55 + pow( a2, 7.0 ) * 0.55 + pow( a3, 5.0 ) * 0.40 * a2;
        float sheet = smoothstep( 0.30, 0.75, b1 * 0.6 + b2 * 0.4 + ( r - 0.55 ) * 0.5 );
        float ice = cover * clamp( 0.16 + 0.42 * sheet + 0.60 * fern, 0.0, 1.0 );
        // here and there a crystal catches the light, and lets it go as the eye moves
        vec2 gp = vW.xz * 7.0, gi = floor( gp ); float h = fract( sin( dot( gi, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
        float far = fwidth( gp.x ) + fwidth( gp.y );
        float glint = step( 0.90, h ) * smoothstep( 0.11 + far * 0.4, 0.0, length( gp - gi - 0.3 - 0.4 * fract( vec2( h * 91.7, h * 57.3 ) ) ) ) * pow( 0.5 + 0.5 * sin( h * 400.0 + dot( cameraPosition - vW, vec3( 3.1, 4.7, 2.9 ) ) ), 4.0 ) / ( 1.0 + far * 2.0 );
        vec3 L = textureLod( uLvA, ( vW + vec3( 0.0, 0.4, 0.0 ) - uLvMin ) * uLvInv, 0.0 ).rgb * uLvAmbient;
        o.rgb = ( vec3( 0.40, 0.55, 0.70 ) * ( L * 1.7 + 0.05 ) * ( 0.7 + 0.8 * fern ) + c * fern * 0.10 * ( 1.0 - age ) ) * ice
          + c * glint * cover * 1.6 * ( 1.0 - age )
          + c * exp( - pow( ( r - g + 0.06 ) * 13.0, 2.0 ) ) * ( 1.0 - vD.z ) * 1.1;
        o.a = ice * 0.85;
        o *= 1.0 - smoothstep( 0.6, 1.0, age );
      } else if ( k < 14.5 ) {
        // a working circle: rings, a seven-pointed star, letters between the rings
        // (strokes are metres wide, whatever the circle is: v is one, in q)
        float v = 1.0 / s;
        vec2 p = rot( vD.z ) * q; float a = atan( p.y, p.x );
        float d = line( r - 0.965, 0.022 * v ) + line( r - 0.925, 0.008 * v ) + line( r - 0.735, 0.014 * v ) + line( r - 0.30, 0.012 * v );
        float cell = 6.2831853 / floor( 11.0 + 2.8 * s ), ca = floor( a / cell ), la = ( a / cell - ca - 0.5 ) * cell;
        vec2 g = vec2( la * 0.83 / 0.072, ( r - 0.83 ) / 0.072 );
        if ( abs( g.y ) < 1.1 ) d += line( rune( g, ca + 11.0 ), 0.085 );
        vec2 w = rot( -vD.z * 2.2 ) * q; float st = 9.0;
        for ( int i = 0; i < 7; i++ ) { float t = float( i ) * 0.8975979; st = min( st, abs( dot( w, vec2( cos( t ), sin( t ) ) ) - 0.735 * 0.2225209 ) ); }
        d += line( st, 0.011 * v ) * step( r, 0.735 );
        float ph = ( a + 3.14159265 ) / 6.2831853;
        d *= smoothstep( ph - 0.02, ph, vD.w * 1.04 );                 // written round, not switched on
        float haze = ( 1.0 - r2 ) * ( 0.05 + 0.10 * nz( vec3( q * 0.6, uLvTime * 0.1 ) ) );
        o.rgb = c * ( d * 1.7 + haze * vD.w );
      } else if ( k < 15.5 ) {
        // where something is about to land: closes to the mark as vD.z runs out
        float t = vD.z, lead = mix( 1.0, 0.34, t * t );
        float d = line( r - 0.93, 0.045 / s ) + line( r - lead, 0.035 / s ) * 1.2;
        float a = atan( q.y, q.x ) * 1.2732395 + uLvTime * 0.9, tick = abs( fract( a ) - 0.5 );
        d += smoothstep( 0.10, 0.07, tick ) * step( 0.70, r ) * step( r, 0.86 ) * 0.9;
        float core = ( 1.0 - smoothstep( 0.0, 0.92, r ) ) * ( 0.10 + 0.9 * t * t * t );
        o.rgb = c * ( d * ( 0.7 + 1.6 * t ) + core * ( 0.6 + 0.8 * nz( vec3( q * 0.6, uLvTime * 0.4 ) ) ) );
      } else {
        // the wake of a blade: a crescent that runs from one end of its arc to
        // the other. vD.z progress, vD.w half the arc
        float a = atan( q.x, q.y ), arc = vD.w, u = ( arc + a ) / ( 2.0 * arc );
        if ( u < 0.0 || u > 1.0 ) discard;
        float head = vD.z * 1.35, back = head - u;
        float trail = smoothstep( 0.0, 0.03, back ) * exp( - back * 3.6 );
        float grain = nz( vec3( r * 2.6, a * 0.18, seed ) );
        float blade = smoothstep( 0.40, 0.93, r ) * smoothstep( 1.0, 0.965, r );
        float edge = exp( - pow( ( r - 0.945 ) * 42.0, 2.0 ) );
        o.rgb = ( c * blade * blade * ( 0.35 + 1.5 * grain * grain ) + mix( c, vec3( 1.0 ), 0.55 ) * edge * 2.6 ) * trail * smoothstep( 0.0, 0.30, u ) * smoothstep( 1.0, 0.80, u );
      }
      gl_FragColor = o * fade;
      return;
    }

    if ( k > 7.5 ) {
      // ---------------------------------------------- what is left of somebody
      // vD.z of it is left, and vD.w was before the last blow
      vec2 p = vec2( abs( q.x ), abs( q.y ) * ${BAR} );
      float d = min( ( 1.0 - p.x - p.y ) * 0.7071, ${BAR} - p.y ), w = fwidth( q.x ) * 0.75;
      float in0 = smoothstep( 0.0, w, d ), in1 = smoothstep( 0.022 - w, 0.022 + w, d ), x = q.x * 0.5 + 0.5;
      float left = smoothstep( w, -w, ( x - vD.z ) * 2.0 ), was = smoothstep( w, -w, ( x - vD.w ) * 2.0 );
      vec3 body = mix( vec3( 0.012, 0.009, 0.012 ), vec3( 0.42, 0.20, 0.09 ), was );
      body = mix( body, c * ( 0.55 + 0.55 * smoothstep( -0.8, 0.9, q.y ) ), left );
      o.rgb = mix( vec3( 0.085, 0.062, 0.045 ), body, in1 ) * in0;
      o.a = in0 * mix( 0.9, mix( 0.72, 1.0, was ), in1 );
      gl_FragColor = o * fade;
      return;
    }

    // ------------------------------------------------ what hangs in the air
    // nothing meets a wall in a straight line: it thins out against the stone
    float soft = min( 0.55, s * 0.55 );
    fade *= smoothstep( -0.04, soft, sdf( vW ) + 0.02 ) * smoothstep( 0.25, 1.1, distance( vW, cameraPosition ) );
    if ( k < 0.5 ) {
      if ( r2 > 1.0 ) discard;
      float f = 1.0 - r2, core = exp( - r2 * 11.0 );
      o.rgb = c * ( f * f * f * 0.42 + core * 2.0 ) + vec3( dot( c, vec3( 0.33 ) ) ) * core * core * 2.2;
    } else if ( k < 1.5 ) {
      if ( r2 > 1.0 ) discard;
      float n = nz( vec3( q * 0.34 + seed * 3.7, seed * 5.0 + age * 0.30 ) ) * 0.62 + nz( vec3( q * 0.8 - vec2( 0.0, age * 0.6 ) + seed, seed * 9.0 ) ) * 0.38;
      float d = ( 1.0 - r2 ) * 1.10 + ( n - 0.5 ) * 1.35 - 0.12 - age * 1.05, a = smoothstep( 0.0, 0.42, d );
      o.rgb = heat( c, clamp( d * 0.85 + 0.12, 0.0, 1.0 ) * ( 1.0 - age * 0.45 ) ) * a;
      o.a = a * 0.22;
    } else if ( k < 2.5 ) {
      if ( r2 > 1.0 ) discard;
      float n = nz( vec3( q * 0.30 + seed * 3.1, seed * 6.0 + age * 0.16 ) ) * 0.64 + nz( vec3( q * 0.78 + seed, seed * 4.0 - age * 0.2 ) ) * 0.36;
      float d = ( 1.0 - r2 ) + ( n - 0.5 ) * 1.25 - age * 0.45, a = smoothstep( 0.02, 0.85, d ) * smoothstep( 0.0, 0.08, age ) * pow( 1.0 - age, 1.3 );
      vec3 L = textureLod( uLvA, ( vW - uLvMin ) * uLvInv, 0.0 ).rgb * uLvAmbient;
      o.rgb = c * ( ( L * 1.3 + 0.05 ) * ( 0.55 + 0.7 * n ) + vD.w * ( 1.0 - age ) ) * a;
      o.a = a;
    } else if ( k < 3.5 ) {
      // a ball of burning gas, seen in the round. It boils, goes to soot from the
      // outside in, and the last of the fire is down in the folds
      if ( r2 > 1.0 ) discard;
      float z = sqrt( 1.0 - r2 ); vec3 p = vec3( q, z ) * 0.46 + seed * 7.0;
      float n = nz( p + vec3( 0.0, - age * 0.16, age * 0.30 ) ) * 0.50 + nz( p * 2.2 + vec3( age * 0.3, - age * 0.35, 1.7 ) ) * 0.32 + nz( p * 4.7 - vec3( 0.0, age * 0.7, 0.0 ) ) * 0.18;
      float d = z * 1.45 - 0.60 + ( n - 0.5 ) * 1.6 - age * age * 0.85, a = smoothstep( 0.0, 0.34, d );
      float t = clamp( 0.84 - age * 1.30 + ( n - 0.5 ) * 2.0, 0.0, 1.0 );
      vec3 L = textureLod( uLvA, ( vW - uLvMin ) * uLvInv, 0.0 ).rgb * uLvAmbient;
      o.rgb = heat( c, t ) * a + vec3( 0.040, 0.035, 0.038 ) * ( L * 2.0 + c * 0.5 * ( 1.0 - age ) ) * a;
      o.a = a * mix( 0.60, 0.88, smoothstep( 0.05, 0.4, age ) );
      o *= 1.0 - smoothstep( 0.62, 1.0, age );
    } else if ( k < 4.5 ) {
      // a bolt in flight: the ball itself, and the fire coming off it
      if ( r2 > 1.0 ) discard;
      float f = 1.0 - r2;
      o.rgb = c * f * f * f * 0.65;
      vec2 b = q / 0.46; float t = uLvTime * 1.7 + seed * 9.0;
      vec2 sp = rot( t * 1.3 ) * b; float lick = nz( vec3( sp * 0.42, t * 0.45 ) );
      float br = length( b ) + ( lick - 0.5 ) * 0.75;
      if ( br < 1.0 ) {
        float z = sqrt( max( 0.0, 1.0 - br * br ) );
        float n = nz( vec3( sp * 0.5, z * 0.5 + t * 0.6 ) ) * 0.6 + nz( vec3( b * 1.3, t * 0.9 ) ) * 0.4;
        float t1 = clamp( 0.30 + z * 0.55 + ( n - 0.5 ) * 1.1, 0.0, 1.0 ), body = smoothstep( 1.0, 0.72, br );
        if ( vD.w > 0.5 ) {
          // and in this one there is a rock, broken open along its cracks
          float crack = pow( 1.0 - abs( n * 2.0 - 1.0 ), 3.5 ), rock = smoothstep( 0.80, 0.66, br );
          o.rgb = mix( o.rgb + heat( c, t1 ) * body, vec3( 0.02, 0.016, 0.015 ) + heat( c, crack ) * 1.1 + c * ( 1.0 - z ) * 0.6, rock );
          o.a = rock;
        } else o.rgb += heat( c, t1 ) * body;
      }
    } else if ( k < 5.5 ) {
      // a shaft of light to navigate by, frayed at both ends
      float x = q.x, y = q.y * 0.5 + 0.5, w = 0.55 + 0.45 * y;
      float f = max( 0.0, 1.0 - x * x / ( w * w ) );
      float n = nz( vec3( x * 0.55 + seed, y * 0.30 - uLvTime * 0.045, uLvTime * 0.035 + seed ) );
      o.rgb = c * f * f * ( 0.35 + 1.1 * n ) * smoothstep( 0.0, 0.10, y ) * pow( 1.0 - y, 1.5 );
    } else if ( k < 6.5 ) {
      // a hole in the air. Whatever is through it is on fire, and falling in
      if ( r > 1.0 ) discard;
      vec2 p = rot( uLvTime * 1.1 + 4.2 * ( 1.0 - r ) ) * q;
      float n = nz( vec3( p * 0.52, uLvTime * 0.16 + seed ) ) * 0.62 + nz( vec3( p * 1.35, uLvTime * 0.27 + seed ) ) * 0.38;
      float x = r - 0.74 - ( n - 0.5 ) * 0.30, hole = smoothstep( 0.02, -0.05, x );
      float veins = pow( n, 3.0 ) * smoothstep( 0.05, 0.70, r );
      o.rgb = heat( c, 0.92 ) * exp( - x * x * 420.0 ) * 1.1 + c * exp( - abs( x ) * 10.0 ) * 0.9 * smoothstep( 1.0, 0.86, r ) + heat( c, clamp( veins * 1.5, 0.0, 1.0 ) ) * hole * 0.55;
      o.a = hole * 0.97;
    } else {
      if ( r > 1.0 ) discard;
      o.rgb = c * shock( r, q, vD.z );
    }
    gl_FragColor = o * fade;
  }
`;

export function createVfxMaterial() {
  const { uLvSdf, uLvA, uLvMin, uLvInv, uLvTime, uLvAmbient } = worldLight;
  return new THREE.ShaderMaterial({
    uniforms: { uLvSdf, uLvA, uLvMin, uLvInv, uLvTime, uLvAmbient, uNoise: { value: noiseVolume() } },
    vertexShader: VERT, fragmentShader: FRAG,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  });
}
