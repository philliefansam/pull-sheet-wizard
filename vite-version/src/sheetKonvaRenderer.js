// ==========================================
// Unified Konva.js Renderer for Homag MPR (.mpr) & Holzher Beam Saw (cpout.*) Sheets
// ==========================================

/**
 * Shared theme palette aligned with Pull Sheet Wizard's Lay-Up Wizard Konva stage.
 */
export function getSheetKonvaPalette(isDark) {
  if (isDark) {
    return {
      boardFill: '#1e293b',
      boardStroke: '#8ab4f8',
      partFill: 'rgba(138, 180, 248, 0.18)',
      partStroke: '#8ab4f8',
      offcutFill: 'rgba(167, 139, 250, 0.09)',
      overlayFill: 'rgba(138, 180, 248, 0.08)',
      overlayStroke: 'rgba(138, 180, 248, 0.45)',
      overlaySecondaryStroke: 'rgba(167, 139, 250, 0.30)',
      secondaryStroke: '#a78bfa',
      chopStroke: '#f59e0b',
      drillFill: 'rgba(56, 189, 248, 0.35)',
      drillStroke: '#38bdf8',
      cropFill: 'rgba(16, 185, 129, 0.06)',
      cropStroke: '#34d399',
      cropBadgeBg: '#064e3b',
      cropBadgeText: '#6ee7b7',
      trimFailStroke: '#f87171',
      trimFailBadgeBg: '#7f1d1d',
      trimFailBadgeText: '#fecaca',
      extStroke: '#9aa0a6',
      accent: '#8ab4f8',
      dimText: '#e8eaed',
      mutedText: '#9aa0a6',
      uiFont: 'Plus Jakarta Sans',
      monoFont: 'JetBrains Mono',
    };
  }

  return {
    boardFill: '#f8fafc',
    boardStroke: '#1a73e8',
    partFill: 'rgba(26, 115, 232, 0.14)',
    partStroke: '#1a73e8',
    offcutFill: 'rgba(99, 102, 241, 0.07)',
    overlayFill: 'rgba(26, 115, 232, 0.06)',
    overlayStroke: 'rgba(26, 115, 232, 0.40)',
    overlaySecondaryStroke: 'rgba(99, 102, 241, 0.25)',
    secondaryStroke: '#6366f1',
    chopStroke: '#d97706',
    drillFill: 'rgba(2, 132, 199, 0.28)',
    drillStroke: '#0284c7',
    cropFill: 'rgba(16, 185, 129, 0.06)',
    cropStroke: '#059669',
    cropBadgeBg: '#ecfdf5',
    cropBadgeText: '#065f46',
    trimFailStroke: '#dc2626',
    trimFailBadgeBg: '#fef2f2',
    trimFailBadgeText: '#b91c1c',
    extStroke: '#64748b',
    accent: '#1a73e8',
    dimText: '#1e293b',
    mutedText: '#64748b',
    uiFont: 'Plus Jakarta Sans',
    monoFont: 'JetBrains Mono',
  };
}

/**
 * Draw an array of contours (line + KA arc segments) onto a Konva canvas context.
 */
function traceContourList(ctx, contours, project, scale, rotated) {
  for (let cIdx = 0; cIdx < contours.length; cIdx++) {
    const segs = contours[cIdx].segments;
    if (!segs || segs.length === 0) continue;

    let lastX = NaN;
    let lastY = NaN;

    for (let sIdx = 0; sIdx < segs.length; sIdx++) {
      const seg = segs[sIdx];
      const [px1, py1] = project(seg.x1, seg.y1);
      const [px2, py2] = project(seg.x2, seg.y2);
      const isConnected =
        Number.isFinite(lastX) &&
        Math.abs(seg.x1 - lastX) < 1e-3 &&
        Math.abs(seg.y1 - lastY) < 1e-3;

      if (seg.type === 'arc') {
        const [pcx, pcy] = project(seg.cx, seg.cy);
        const rPx = seg.r * scale;
        if (rPx > 0.1) {
          if (seg.fullCircle) {
            ctx.moveTo(pcx + rPx, pcy);
            ctx.arc(pcx, pcy, rPx, 0, Math.PI * 2, false);
          } else {
            if (!isConnected) {
              ctx.moveTo(px1, py1);
            }
            const a1 = Math.atan2(py1 - pcy, px1 - pcx);
            const a2 = Math.atan2(py2 - pcy, px2 - pcx);
            // Normal Y-flip preserves canvas anticlockwise flag; 90-deg CW swap+Y-flip inverts winding
            const anticlockwise = rotated ? !seg.ccw : seg.ccw;
            ctx.arc(pcx, pcy, rPx, a1, a2, anticlockwise);
          }
        }
      } else {
        if (!isConnected) {
          ctx.moveTo(px1, py1);
        }
        ctx.lineTo(px2, py2);
      }

      lastX = seg.x2;
      lastY = seg.y2;
    }
  }
}

/**
 * Build reusable Konva shapes for parts, secondary/offcut cuts, chop/kerf cuts, and drills.
 */
export function createSheetGeometryGroup({
  Konva,
  drawing,
  originX,
  originY,
  scale,
  viewWidth,
  viewHeight,
  rotated = false,
  offsetX = 0,
  offsetY = 0,
  mode = 'preview',
  visibility = {},
  clipToSheet = false,
  palette,
}) {
  const isOverlay = mode === 'layup-overlay';
  const pal = palette || getSheetKonvaPalette(false);

  const project = (x, y) => {
    if (rotated) {
      return [
        originX + (y - offsetY) * scale,
        originY + (viewHeight - (x - offsetX)) * scale,
      ];
    }
    return [
      originX + (x - offsetX) * scale,
      originY + (viewHeight - (y - offsetY)) * scale,
    ];
  };

  const partContours = [];
  const secondaryContours = [];
  const chopContours = [];
  const contours = (drawing && drawing.contours) || [];
  for (let i = 0; i < contours.length; i++) {
    const c = contours[i];
    if (c.category === 'part') partContours.push(c);
    else if (c.category === 'chop') chopContours.push(c);
    else secondaryContours.push(c);
  }
  const drills = (drawing && drawing.drills) || [];
  const horizontalDrills = (drawing && drawing.horizontalDrills) || [];
  const isCpoutSecondary = !isOverlay && Boolean(drawing && drawing.sourceType === 'cpout');

  const groupConfig = { listening: false };
  if (clipToSheet) {
    groupConfig.clipX = originX;
    groupConfig.clipY = originY;
    groupConfig.clipWidth = viewWidth * scale;
    groupConfig.clipHeight = viewHeight * scale;
  }
  const group = new Konva.Group(groupConfig);

  const partsShape = new Konva.Shape({
    visible: visibility.parts !== false,
    listening: false,
    fill: isOverlay ? pal.overlayFill : pal.partFill,
    stroke: isOverlay ? pal.overlayStroke : pal.partStroke,
    strokeWidth: isOverlay ? 1.25 : 1.75,
    dash: isOverlay ? [4, 3] : undefined,
    lineJoin: 'round',
    lineCap: 'round',
    sceneFunc(ctx, shape) {
      if (partContours.length === 0) return;
      ctx.beginPath();
      traceContourList(ctx, partContours, project, scale, rotated);
      ctx.fillStrokeShape(shape);
    },
  });

  const secondaryShape = new Konva.Shape({
    visible: visibility.secondary !== false,
    listening: false,
    fill: isCpoutSecondary ? pal.offcutFill : undefined,
    stroke: isOverlay ? pal.overlaySecondaryStroke : pal.secondaryStroke,
    strokeWidth: isOverlay ? 0.9 : 1.15,
    dash: [3, 3],
    lineJoin: 'round',
    lineCap: 'round',
    sceneFunc(ctx, shape) {
      if (secondaryContours.length === 0) return;
      ctx.beginPath();
      traceContourList(ctx, secondaryContours, project, scale, rotated);
      if (isCpoutSecondary) {
        ctx.fillStrokeShape(shape);
      } else {
        ctx.strokeShape(shape);
      }
    },
  });

  const chopShape = new Konva.Shape({
    visible: !isOverlay && visibility.chop === true,
    listening: false,
    stroke: pal.chopStroke,
    strokeWidth: 1.4,
    dash: [6, 4],
    lineCap: 'round',
    sceneFunc(ctx, shape) {
      if (chopContours.length === 0) return;
      ctx.beginPath();
      traceContourList(ctx, chopContours, project, scale, rotated);
      ctx.strokeShape(shape);
    },
  });

  const drillsShape = new Konva.Shape({
    visible: visibility.drills !== false,
    listening: false,
    fill: pal.drillFill,
    stroke: isOverlay ? pal.overlayStroke : pal.drillStroke,
    strokeWidth: isOverlay ? 0.8 : 1.1,
    sceneFunc(ctx, shape) {
      if (drills.length === 0 && horizontalDrills.length === 0) return;
      if (drills.length > 0) {
        ctx.beginPath();
        for (let i = 0; i < drills.length; i++) {
          const d = drills[i];
          const [px, py] = project(d.x, d.y);
          const rPx = Math.max(isOverlay ? 1.6 : 2.1, (d.diameter * 0.5) * scale);
          ctx.moveTo(px + rPx, py);
          ctx.arc(px, py, rPx, 0, Math.PI * 2, false);
        }
        ctx.fillStrokeShape(shape);
      }
      if (horizontalDrills.length > 0) {
        ctx.save();
        ctx.strokeStyle = isOverlay ? pal.overlayStroke : pal.drillStroke;
        ctx.lineCap = 'round';
        for (let i = 0; i < horizontalDrills.length; i++) {
          const hd = horizontalDrills[i];
          const [px1, py1] = project(hd.x1, hd.y1);
          const [px2, py2] = project(hd.x2, hd.y2);
          const boreWidthPx = Math.max(2, hd.diameter * scale);
          ctx.beginPath();
          ctx.lineWidth = boreWidthPx;
          ctx.moveTo(px1, py1);
          ctx.lineTo(px2, py2);
          ctx.stroke();

          const dx = px2 - px1;
          const dy = py2 - py1;
          const len = Math.hypot(dx, dy);
          if (len > 0) {
            const nx = -dy / len;
            const ny = dx / len;
            const tickHalf = Math.max(2.5, boreWidthPx * 0.75);
            ctx.beginPath();
            ctx.lineWidth = isOverlay ? 1.0 : 1.4;
            ctx.moveTo(px1 - nx * tickHalf, py1 - ny * tickHalf);
            ctx.lineTo(px1 + nx * tickHalf, py1 + ny * tickHalf);
            ctx.stroke();
          }
        }
        ctx.restore();
      }
    },
  });

  group.add(chopShape, secondaryShape, partsShape, drillsShape);

  return {
    group,
    shapes: {
      parts: partsShape,
      secondary: secondaryShape,
      chop: chopShape,
      drills: drillsShape,
    },
  };
}

/**
 * Render the standalone 2D Sheet Preview Konva stage (Homag MPR or Holzher Beam Saw CPOUT).
 */
export function renderSheetPreviewStage({
  Konva,
  container,
  drawing,
  resolvedDims,
  visibility = {},
  isDark = false,
}) {
  const pal = getSheetKonvaPalette(isDark);
  const stageW = 680;
  const stageH = 420;

  const stage = new Konva.Stage({
    container,
    width: stageW,
    height: stageH,
  });

  const layer = new Konva.Layer();

  const rawL = Math.max(1, (drawing && drawing.raw_max_y) || (resolvedDims && resolvedDims.rawY) || 96);
  const rawW = Math.max(1, (drawing && drawing.raw_max_x) || (resolvedDims && resolvedDims.rawX) || 48);

  const marginL = 62;
  const marginT = 46;
  const marginR = 36;
  const marginB = 46;
  const maxDrawW = stageW - marginL - marginR;
  const maxDrawH = stageH - marginT - marginB;

  const scale = Math.min(maxDrawW / rawL, maxDrawH / rawW);
  const sheetPxW = rawL * scale;
  const sheetPxH = rawW * scale;
  const originX = marginL + (maxDrawW - sheetPxW) * 0.5;
  const originY = marginT + (maxDrawH - sheetPxH) * 0.5;

  // 1. Raw Stock Board
  const boardRect = new Konva.Rect({
    x: originX,
    y: originY,
    width: sheetPxW,
    height: sheetPxH,
    fill: pal.boardFill,
    stroke: pal.boardStroke,
    strokeWidth: 1.5,
    cornerRadius: 2,
    listening: false,
  });
  layer.add(boardRect);

  // Origin (0,0) corner reference marker (bottom-left)
  const originDot = new Konva.Circle({
    x: originX,
    y: originY + sheetPxH,
    radius: 3.5,
    fill: pal.accent,
    listening: false,
  });
  const originLbl = new Konva.Text({
    x: originX - 2,
    y: originY + sheetPxH + 7,
    text: '(0, 0)',
    fontSize: 10,
    fontFamily: pal.monoFont,
    fill: pal.mutedText,
    listening: false,
  });
  layer.add(originDot, originLbl);

  // 2. Blueprint Dimension Lines (Top = Length raw_max_y, Left = Width raw_max_x)
  const topDimY = originY - 18;
  const leftDimX = originX - 18;

  layer.add(
    new Konva.Line({ points: [originX, originY - 24, originX, originY], stroke: pal.extStroke, strokeWidth: 1, listening: false }),
    new Konva.Line({ points: [originX + sheetPxW, originY - 24, originX + sheetPxW, originY], stroke: pal.extStroke, strokeWidth: 1, listening: false }),
    new Konva.Line({ points: [originX, topDimY, originX + sheetPxW, topDimY], stroke: pal.accent, strokeWidth: 1, listening: false }),
    new Konva.Line({ points: [originX - 4, topDimY + 4, originX + 4, topDimY - 4], stroke: pal.accent, strokeWidth: 1.5, listening: false }),
    new Konva.Line({ points: [originX + sheetPxW - 4, topDimY + 4, originX + sheetPxW + 4, topDimY - 4], stroke: pal.accent, strokeWidth: 1.5, listening: false }),
    new Konva.Text({
      x: originX,
      y: topDimY - 17,
      width: sheetPxW,
      text: `${rawL.toFixed(2).replace(/\.00$/, '')}" (Length)`,
      fontSize: 12,
      fontFamily: pal.monoFont,
      fontStyle: 'bold',
      fill: pal.dimText,
      align: 'center',
      listening: false,
    }),
    new Konva.Line({ points: [originX - 24, originY, originX, originY], stroke: pal.extStroke, strokeWidth: 1, listening: false }),
    new Konva.Line({ points: [originX - 24, originY + sheetPxH, originX, originY + sheetPxH], stroke: pal.extStroke, strokeWidth: 1, listening: false }),
    new Konva.Line({ points: [leftDimX, originY, leftDimX, originY + sheetPxH], stroke: pal.accent, strokeWidth: 1, listening: false }),
    new Konva.Line({ points: [leftDimX - 4, originY + 4, leftDimX + 4, originY - 4], stroke: pal.accent, strokeWidth: 1.5, listening: false }),
    new Konva.Line({ points: [leftDimX - 4, originY + sheetPxH + 4, leftDimX + 4, originY + sheetPxH - 4], stroke: pal.accent, strokeWidth: 1.5, listening: false }),
    new Konva.Text({
      x: leftDimX - 18,
      y: originY + sheetPxH,
      width: sheetPxH,
      text: `${rawW.toFixed(2).replace(/\.00$/, '')}" (Width)`,
      fontSize: 12,
      fontFamily: pal.monoFont,
      fontStyle: 'bold',
      fill: pal.dimText,
      align: 'center',
      rotation: -90,
      listening: false,
    })
  );

  // 3. Sheet Geometry Layers
  const { group: geoGroup, shapes: geometryShapes } = createSheetGeometryGroup({
    Konva,
    drawing,
    originX,
    originY,
    scale,
    viewWidth: rawL,
    viewHeight: rawW,
    rotated: false,
    mode: 'preview',
    visibility,
    clipToSheet: false,
    palette: pal,
  });
  layer.add(geoGroup);

  // 4. Recommended / Final Pull Crop Box
  const finWid = Math.min(rawW, (resolvedDims && resolvedDims.finX) || rawW);
  const finLen = Math.min(rawL, (resolvedDims && resolvedDims.finY) || rawL);
  const isWhole = finLen >= rawL - 0.01 && finWid >= rawW - 0.01;

  let cropX0 = 0;
  let cropY0 = 0;
  if (drawing && drawing.bounds) {
    const b = drawing.bounds;
    const extraX = Math.max(0, finLen - (b.maxX - b.minX));
    const extraY = Math.max(0, finWid - (b.maxY - b.minY));
    cropX0 = Math.max(0, Math.min(rawL - finLen, b.minX - extraX * 0.5));
    cropY0 = Math.max(0, Math.min(rawW - finWid, b.minY - extraY * 0.5));
  }

  const cropPxX = originX + cropX0 * scale;
  const cropPxY = originY + (rawW - (cropY0 + finWid)) * scale;
  const cropPxW = finLen * scale;
  const cropPxH = finWid * scale;

  const cropBoxGroup = new Konva.Group({
    visible: visibility.crop !== false,
    listening: false,
  });

  cropBoxGroup.add(
    new Konva.Rect({
      x: cropPxX,
      y: cropPxY,
      width: cropPxW,
      height: cropPxH,
      fill: pal.cropFill,
      stroke: pal.cropStroke,
      strokeWidth: 1.75,
      dash: [7, 4],
      cornerRadius: 2,
    })
  );

  const cropLabelText = isWhole
    ? `Pull: Whole Sheet (${finWid.toFixed(1)}" × ${finLen.toFixed(1)}")`
    : `Pull Crop: ${finWid.toFixed(1)}" × ${finLen.toFixed(1)}"`;
  const cropLabelMeasure = new Konva.Text({
    text: cropLabelText,
    fontSize: 10,
    fontFamily: pal.monoFont,
    fontStyle: 'bold',
  });
  const badgeW = cropLabelMeasure.width() + 14;
  const badgeH = 20;
  const badgeX = Math.max(originX + 4, cropPxX + cropPxW - badgeW - 6);
  const badgeY = Math.max(originY + 4, cropPxY + 6);

  cropBoxGroup.add(
    new Konva.Rect({
      x: badgeX,
      y: badgeY,
      width: badgeW,
      height: badgeH,
      fill: pal.cropBadgeBg,
      stroke: pal.cropStroke,
      strokeWidth: 1,
      cornerRadius: 5,
    }),
    new Konva.Text({
      x: badgeX,
      y: badgeY + 5,
      width: badgeW,
      text: cropLabelText,
      fontSize: 10,
      fontFamily: pal.monoFont,
      fontStyle: 'bold',
      fill: pal.cropBadgeText,
      align: 'center',
    })
  );
  layer.add(cropBoxGroup);

  // 5. Highlight Failed Trim Edges (Trim? X)
  const failedEdges = (drawing && drawing.failedTrimEdges) || [];
  for (let i = 0; i < failedEdges.length; i++) {
    const edge = failedEdges[i];
    let points = null;
    let lblX = originX;
    let lblY = originY;

    if (edge === 'left') {
      points = [originX, originY, originX, originY + sheetPxH];
      lblX = originX + 6;
      lblY = originY + sheetPxH * 0.5 - 10;
    } else if (edge === 'right') {
      points = [originX + sheetPxW, originY, originX + sheetPxW, originY + sheetPxH];
      lblX = originX + sheetPxW - 64;
      lblY = originY + sheetPxH * 0.5 - 10;
    } else if (edge === 'bottom') {
      points = [originX, originY + sheetPxH, originX + sheetPxW, originY + sheetPxH];
      lblX = originX + sheetPxW * 0.5 - 29;
      lblY = originY + sheetPxH - 24;
    } else if (edge === 'top') {
      points = [originX, originY, originX + sheetPxW, originY];
      lblX = originX + sheetPxW * 0.5 - 29;
      lblY = originY + 6;
    }

    if (points) {
      layer.add(
        new Konva.Line({
          points,
          stroke: pal.trimFailStroke,
          strokeWidth: 4,
          lineCap: 'round',
          listening: false,
        }),
        new Konva.Rect({
          x: lblX,
          y: lblY,
          width: 58,
          height: 18,
          fill: pal.trimFailBadgeBg,
          stroke: pal.trimFailStroke,
          strokeWidth: 1,
          cornerRadius: 4,
          listening: false,
        }),
        new Konva.Text({
          x: lblX,
          y: lblY + 4,
          width: 58,
          text: 'NO TRIM',
          fontSize: 9,
          fontFamily: pal.monoFont,
          fontStyle: 'bold',
          fill: pal.trimFailBadgeText,
          align: 'center',
          listening: false,
        })
      );
    }
  }

  stage.add(layer);
  layer.batchDraw();

  return {
    stage,
    layer,
    geometryShapes,
    cropBoxGroup,
  };
}
