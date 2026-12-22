import * as THREE from 'three';

// Uniforms shared by the custom shaders (facades, ground, signs).
export const shared = {
  uNight: { value: 1 },      // 0 = day, 1 = night
  uTime: { value: 0 },
  uWet: { value: 1 },        // road wetness 0..1
  uRain: { value: 0.6 },
};

export type Quality = 'low' | 'medium' | 'high';
export const QUALITY: Record<Quality, { pixelRatio: number; bloom: boolean; shadows: boolean; shadowSize: number; viewDist: number; msaa: number; peds: number; cars: number; reflections: boolean }> = {
  low: { pixelRatio: 0.75, bloom: false, shadows: false, shadowSize: 1024, viewDist: 260, msaa: 0, peds: 40, cars: 16, reflections: false },
  medium: { pixelRatio: 1, bloom: true, shadows: true, shadowSize: 1024, viewDist: 380, msaa: 0, peds: 80, cars: 28, reflections: true },
  high: { pixelRatio: Math.min(window.devicePixelRatio || 1, 1.5), bloom: true, shadows: true, shadowSize: 2048, viewDist: 520, msaa: 4, peds: 120, cars: 40, reflections: true },
};
