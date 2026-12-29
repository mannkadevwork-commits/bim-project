import { useState, useEffect, useCallback, useRef } from 'react';
import { Plus, Pencil, Trash2, Loader2, Box, FileBox, X, Sparkles, Power } from 'lucide-react';
import { generateGlbThumbnail } from '../../utils/glbThumbnail';
import { generateIfcThumbnail } from '../../utils/ifcThumbnail';

const API = import.meta.env.VITE_API_URL || 'http://localhost:3000';
const assetUrl = (url) => (url && url.startsWith('/') ? `${API}${url}` : url);

function rgbToHex(rgb) {
  if (!Array.isArray(rgb) || rgb.length < 3) return '#cccccc';
  const [r, g, b] = rgb.map(v => Math.round(v * 255));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

function hexToRgb(hex) {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  return [parseFloat(r.toFixed(3)), parseFloat(g.toFixed(3)), parseFloat(b.toFixed(3))];
}

function ItemForm({ initial, categories, categoryId, onSave, onCancel }) {
  const [name, setName] = useState(initial?.name || '');
  const [slug, setSlug] = useState(initial?.slug || '');
  const [description, setDescription] = useState(initial?.description || '');
  const [catId, setCatId] = useState(initial?.category_id || categoryId || '');
  const [colorHex, setColorHex] = useState(rgbToHex(initial?.color_rgb));
  const [attributes, setAttributes] = useState(initial?.attributes ? JSON.stringify(initial.attributes, null, 2) : '{}');
  const [thumbnail, setThumbnail] = useState(null);
  const [thumbnailPreview, setThumbnailPreview] = useState(null);
  const [thumbnailManuallySelected, setThumbnailManuallySelected] = useState(false);
  const thumbnailPreviewRef = useRef(null);
  const thumbnailGenerationRef = useRef(0);
  const [modelFile, setModelFile] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [uploadProgress, setUploadProgress] = useState('');
  const [generatingThumb, setGeneratingThumb] = useState(false);
  const [isActive, setIsActive] = useState(initial?.is_active !== false);
  const initialAttributes = (() => {
    if (initial?.attributes && typeof initial.attributes === 'object') return initial.attributes;
    if (typeof initial?.attributes === 'string') {
      try { return JSON.parse(initial.attributes); } catch (_) { return {}; }
    }
    return {};
  })();
  const inferredWallArt = Boolean(
    initialAttributes.isWallArt || initialAttributes.is_wall_art || initialAttributes.assetCategory === 'wall-art' ||
    /wall art|painting|canvas|picture frame|poster/i.test(`${initial?.name || ''} ${initial?.category_name || ''}`)
  );
  const initialStoredWallAxis = initialAttributes.wallMountForwardAxis || initialAttributes.wall_mount_forward_axis || '';
  const initialWallAxisFlagPresent = Object.prototype.hasOwnProperty.call(initialAttributes, 'wallMountForwardAxisExplicit') || Object.prototype.hasOwnProperty.call(initialAttributes, 'wall_mount_forward_axis_explicit');
  const initialWallAxisExplicit = initialWallAxisFlagPresent
    ? (initialAttributes.wallMountForwardAxisExplicit === true || initialAttributes.wall_mount_forward_axis_explicit === true)
    : Boolean(initialStoredWallAxis && String(initialStoredWallAxis).toUpperCase() !== '-Z');
  const initialWallForwardAxis = inferredWallArt && !initialWallAxisExplicit
    ? '+Z'
    : String(initialStoredWallAxis || (inferredWallArt ? '+Z' : '-Z'));
  const storedMountingSurface = String(initialAttributes.mountingSurface || initialAttributes.mounting_surface || '').toLowerCase();
  const initialPlacementSurface = String(initialAttributes.placementSurface || initialAttributes.placement_surface || (inferredWallArt || initialAttributes.wallMounted || storedMountingSurface === 'wall' ? 'wall' : (['ceiling', 'ceiling-surface'].includes(storedMountingSurface) || /\b(tube\s*light|tubelight|ceiling\s*light|pendant|chandelier|downlight|led\s*batten|batten\s*light|linear\s*light)\b/i.test(`${initial?.name || ''} ${initial?.category_name || ''}`) ? 'surface' : 'floor'))).toLowerCase();
  const [placementSurface, setPlacementSurface] = useState(['ceiling', 'ceiling-surface'].includes(initialPlacementSurface) ? 'surface' : initialPlacementSurface);
  const [isWallArt, setIsWallArt] = useState(inferredWallArt);
  const [wallForwardAxis, setWallForwardAxis] = useState(initialWallForwardAxis);
  const [wallForwardAxisExplicit, setWallForwardAxisExplicit] = useState(initialWallAxisExplicit);
  const [wallMountDepth, setWallMountDepth] = useState(String(initialAttributes.wallMountDepth || initialAttributes.wall_mount_depth || ''));
  const [wallMountWidth, setWallMountWidth] = useState(String(initialAttributes.wallMountWidth || initialAttributes.wall_mount_width || ''));
  const [wallMountHeight, setWallMountHeight] = useState(String(initialAttributes.wallMountHeight || initialAttributes.wall_mount_height || ''));
  const [wallMountOffset, setWallMountOffset] = useState(String(initialAttributes.wallMountOffset || initialAttributes.wall_mount_offset || ''));
  const [ceilingMountAxis, setCeilingMountAxis] = useState(String(initialAttributes.ceilingMountAxis || initialAttributes.ceiling_mount_axis || '+Y'));
  const [ceilingLengthAxis, setCeilingLengthAxis] = useState(String(initialAttributes.ceilingLengthAxis || initialAttributes.ceiling_length_axis || '+X'));
  const [ceilingMountDepth, setCeilingMountDepth] = useState(String(initialAttributes.ceilingMountDepth || initialAttributes.ceiling_mount_depth || ''));
  const [ceilingMountOffset, setCeilingMountOffset] = useState(String(initialAttributes.ceilingMountOffset || initialAttributes.ceiling_mount_offset || '0.012'));

  const isGlbItem = modelFile
    ? /\.glb$/i.test(modelFile.name)
    : String(initial?.file_type || '').toLowerCase() === 'glb'
      || /\.glb(?:$|[?#])/i.test(String(initial?.model_url || ''));

  const updateThumbnailPreview = (url) => {
    if (thumbnailPreviewRef.current && thumbnailPreviewRef.current !== url) {
      URL.revokeObjectURL(thumbnailPreviewRef.current);
    }
    thumbnailPreviewRef.current = url || null;
    setThumbnailPreview(url || null);
  };

  useEffect(() => () => {
    thumbnailGenerationRef.current += 1;
    if (thumbnailPreviewRef.current) URL.revokeObjectURL(thumbnailPreviewRef.current);
  }, []);

  const handleModelChange = async (file) => {
    setModelFile(file || null);
    if (!file) return;

    const name = String(file.name || '').toLowerCase();
    if (!name.endsWith('.glb') && !name.endsWith('.ifc')) {
      setError('Choose a valid .glb or .ifc model file.');
      return;
    }
    setError('');

    // An explicitly chosen thumbnail belongs to the administrator. Otherwise,
    // regenerate it whenever the model changes so the catalogue preview cannot
    // accidentally keep showing a previously selected GLB.
    if (thumbnailManuallySelected) return;

    const generationId = ++thumbnailGenerationRef.current;
    setGeneratingThumb(true);
    try {
      const blob = name.endsWith('.glb')
        ? await generateGlbThumbnail(file)
        : await generateIfcThumbnail(file);
      if (generationId !== thumbnailGenerationRef.current) return;
      if (!blob) throw new Error('Thumbnail renderer returned an empty image.');
      const previewUrl = URL.createObjectURL(blob);
      updateThumbnailPreview(previewUrl);
      setThumbnail(new File([blob], 'thumbnail.jpg', { type: 'image/jpeg' }));
    } catch (e) {
      if (generationId === thumbnailGenerationRef.current) {
        console.warn('Thumbnail generation failed:', e);
      }
    } finally {
      if (generationId === thumbnailGenerationRef.current) setGeneratingThumb(false);
    }
  };

  const handleThumbnailChange = (file) => {
    // Cancel an in-flight autogenerated thumbnail before applying a manual one.
    thumbnailGenerationRef.current += 1;
    setGeneratingThumb(false);
    setThumbnailManuallySelected(!!file);
    setThumbnail(file || null);
    if (file) updateThumbnailPreview(URL.createObjectURL(file));
    else updateThumbnailPreview(null);
  };

  const handleNameChange = (val) => {
    setName(val);
    if (!initial) setSlug(val.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''));
    if (/\b(wall art|artwork|paintings?|canvases?|poster|picture frames?)\b/i.test(val)) {
      setPlacementSurface('wall');
      setIsWallArt(true);
      if (!wallForwardAxisExplicit) setWallForwardAxis('+Z');
    } else if (/\b(tube light|ceiling light|ceiling lamp|pendant|chandelier|downlight|led batten|linear light|ceiling fan)\b/i.test(val)) {
      setPlacementSurface('surface');
      setIsWallArt(false);
    }
  };

  const handleCategoryChange = (value) => {
    setCatId(value);
    const selectedCategory = categories.find((category) => String(category.id) === String(value));
    if (/\b(wall art|artwork|paintings?|canvases?|decorative art)\b/i.test(String(selectedCategory?.name || ''))) {
      setPlacementSurface('wall');
      setIsWallArt(true);
      if (!wallForwardAxisExplicit) setWallForwardAxis('+Z');
    } else if (/\b(ceiling|lighting fixtures|tube lights|pendants|chandeliers)\b/i.test(String(selectedCategory?.name || ''))) {
      setPlacementSurface('surface');
      setIsWallArt(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!name.trim() || !slug.trim()) { setError('Name and slug are required'); return; }
    if (!initial && !modelFile) { setError('Model file (.ifc or .glb) is required'); return; }
    let mergedAttributes;
    try { mergedAttributes = JSON.parse(attributes); } catch { setError('Attributes must be valid JSON'); return; }
    if (!mergedAttributes || typeof mergedAttributes !== 'object' || Array.isArray(mergedAttributes)) { setError('Attributes must be a JSON object'); return; }
    const numericAttribute = (value) => { const parsed = Number(value); return Number.isFinite(parsed) && parsed > 0 ? parsed : null; };
    const clearWallMountAttributes = () => {
      ['wallMounted', 'wallPlacementKind', 'wallMountForwardAxis', 'wallMountForwardAxisExplicit', 'wallMountDepth', 'wallMountWidth', 'wallMountHeight', 'wallMountOffset'].forEach((key) => delete mergedAttributes[key]);
    };
    const clearCeilingMountAttributes = () => {
      ['ceilingMountAxis', 'ceilingLengthAxis', 'ceilingMountDepth', 'ceilingMountOffset', 'mountingSurface', 'mountingType', 'isLightFixture'].forEach((key) => delete mergedAttributes[key]);
    };
    if (placementSurface === 'wall') {
      clearCeilingMountAttributes();
      mergedAttributes.placementSurface = 'wall';
      mergedAttributes.mountingSurface = 'wall';
      mergedAttributes.mountingType = 'surface';
      mergedAttributes.wallMounted = true;
      mergedAttributes.wallPlacementKind = 'surface';
      mergedAttributes.pivotMode = 'center';
      mergedAttributes.wallMountForwardAxis = ['-Z', '+Z', '-X', '+X'].includes(wallForwardAxis) ? wallForwardAxis : (isWallArt ? '+Z' : '-Z');
      mergedAttributes.wallMountForwardAxisExplicit = wallForwardAxisExplicit;
      if (isWallArt) { mergedAttributes.isWallArt = true; mergedAttributes.assetCategory = 'wall-art'; }
      else { delete mergedAttributes.isWallArt; if (mergedAttributes.assetCategory === 'wall-art') delete mergedAttributes.assetCategory; }
      for (const [key, value] of Object.entries({ wallMountDepth, wallMountWidth, wallMountHeight, wallMountOffset })) {
        const parsed = numericAttribute(value);
        if (parsed == null) delete mergedAttributes[key]; else mergedAttributes[key] = parsed;
      }
    } else if (placementSurface === 'surface') {
      clearWallMountAttributes();
      mergedAttributes.placementSurface = 'surface';
      mergedAttributes.mountingSurface = 'ceiling';
      mergedAttributes.mountingType = 'surface';
      mergedAttributes.pivotMode = 'center';
      mergedAttributes.ceilingMountAxis = ['+X', '-X', '+Y', '-Y', '+Z', '-Z'].includes(ceilingMountAxis) ? ceilingMountAxis : '+Y';
      mergedAttributes.ceilingLengthAxis = ['+X', '-X', '+Y', '-Y', '+Z', '-Z'].includes(ceilingLengthAxis) ? ceilingLengthAxis : '+X';
      for (const [key, value] of Object.entries({ ceilingMountDepth, ceilingMountOffset })) {
        const parsed = Number(value);
        if (Number.isFinite(parsed) && parsed >= 0) mergedAttributes[key] = parsed;
        else delete mergedAttributes[key];
      }
      if (/lighting|light|lamp|tube|pendant|chandelier|downlight|luminaire|led/i.test(`${name} ${initial?.category_name || ''}`)) {
        mergedAttributes.isLightFixture = true;
        mergedAttributes.assetCategory = 'lighting';
      }
      delete mergedAttributes.isWallArt;
    } else {
      clearWallMountAttributes();
      clearCeilingMountAttributes();
      ['placementSurface', 'pivotMode', 'isWallArt'].forEach((key) => delete mergedAttributes[key]);
      if (mergedAttributes.assetCategory === 'wall-art' || mergedAttributes.assetCategory === 'lighting') delete mergedAttributes.assetCategory;
    }

    setSaving(true);
    setError('');
    setUploadProgress('Uploading...');
    const fd = new FormData();
    fd.append('name', name.trim());
    fd.append('slug', slug.trim());
    fd.append('description', description.trim());
    fd.append('category_id', catId);
    // GLB appearance belongs to its embedded glTF materials/textures. Do not
    // send catalogue display colour metadata for a GLB item.
    if (!isGlbItem) fd.append('color_rgb', JSON.stringify(hexToRgb(colorHex)));
    fd.append('attributes', JSON.stringify(mergedAttributes));
    fd.append('is_active', isActive);
    if (thumbnail) fd.append('thumbnail', thumbnail);
    if (modelFile) fd.append('model', modelFile);

    try {
      const url = initial ? `${API}/api/admin/items/${initial.id}` : `${API}/api/admin/items`;
      const res = await fetch(url, { method: initial ? 'PUT' : 'POST', body: fd });
      if (!res.ok) { const err = await res.json(); throw new Error(err.error || 'Save failed'); }
      setUploadProgress('');
      onSave();
    } catch (err) {
      setError(err.message);
      setUploadProgress('');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-900 p-5 mb-4">
      <div className="flex items-center justify-between mb-4">
        <p className="text-sm font-bold text-slate-800 dark:text-white">{initial ? 'Edit Item' : 'Add New Item'}</p>
        <button onClick={onCancel} className="text-slate-400 hover:text-slate-600 cursor-pointer"><X className="w-4 h-4" /></button>
      </div>
      {error && <p className="text-xs text-rose-500 bg-rose-50 dark:bg-rose-900/20 px-3 py-2 rounded-lg mb-3">{error}</p>}
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-[10px] text-slate-500 dark:text-slate-400 block mb-1">Name *</label>
            <input type="text" value={name} onChange={e => handleNameChange(e.target.value)} placeholder="e.g. Traditional Sofa"
              className="w-full text-xs px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 outline-none focus:border-indigo-400" required />
          </div>
          <div>
            <label className="text-[10px] text-slate-500 dark:text-slate-400 block mb-1">Slug *</label>
            <input type="text" value={slug} onChange={e => setSlug(e.target.value)} placeholder="e.g. sofa-traditional"
              className="w-full text-xs px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 outline-none focus:border-indigo-400 font-mono" required />
          </div>
        </div>
        <div className={isGlbItem ? 'grid grid-cols-1 gap-3' : 'grid grid-cols-2 gap-3'}>
          <div>
            <label className="text-[10px] text-slate-500 dark:text-slate-400 block mb-1">Category *</label>
            <select value={catId} onChange={e => handleCategoryChange(e.target.value)}
              className="w-full text-xs px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 outline-none focus:border-indigo-400" required>
              <option value="">— Select category —</option>
              {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          {!isGlbItem && (
            <div>
              <label className="text-[10px] text-slate-500 dark:text-slate-400 block mb-1">Display Color (IFC catalogue metadata)</label>
              <div className="flex items-center gap-2">
                <input type="color" value={colorHex} onChange={e => setColorHex(e.target.value)}
                  className="w-10 h-8 rounded border border-slate-200 dark:border-slate-700 cursor-pointer bg-transparent" />
                <span className="text-xs font-mono text-slate-500">{colorHex}</span>
              </div>
            </div>
          )}
        </div>
        {isGlbItem && (
          <p className="text-[10px] leading-relaxed text-emerald-600 dark:text-emerald-400">
            GLB appearance is taken from the model’s embedded materials and textures. Catalogue color overrides are disabled for GLB assets.
          </p>
        )}
        <div>
          <label className="text-[10px] text-slate-500 dark:text-slate-400 block mb-1">Description</label>
          <textarea value={description} onChange={e => setDescription(e.target.value)} placeholder="Optional description..." rows={2}
            className="w-full text-xs px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 outline-none focus:border-indigo-400 resize-none" />
        </div>
        <section className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/40 p-3 space-y-3">
          <div>
            <p className="text-xs font-bold text-slate-800 dark:text-slate-100">Placement behavior</p>
            <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">Tell the editor how this GLB should be placed in the room.</p>
          </div>
          <div>
            <label className="text-[10px] text-slate-500 dark:text-slate-400 block mb-1">Mounting surface</label>
            <select value={placementSurface} onChange={(event) => setPlacementSurface(event.target.value)} className="w-full text-xs px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200">
              <option value="floor">Floor / furniture</option>
              <option value="wall">Wall mounted</option>
              <option value="surface">Ceiling-mounted fixture</option>
            </select>
          </div>
          {placementSurface === 'wall' && (
            <>
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                <input type="checkbox" checked={isWallArt} onChange={(event) => { const checked = event.target.checked; setIsWallArt(checked); if (checked && !wallForwardAxisExplicit) setWallForwardAxis('+Z'); }} className="accent-indigo-600" />
                Treat as painting / wall art
              </label>
              <div>
                <label className="text-[10px] text-slate-500 dark:text-slate-400 block mb-1">Which local axis points out of the asset's front?</label>
                <select value={wallForwardAxis} onChange={(event) => { setWallForwardAxis(event.target.value); setWallForwardAxisExplicit(true); }} className="w-full text-xs px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200">
                  <option value="+Z">+Z (local front axis)</option><option value="-Z">-Z</option><option value="-X">-X</option><option value="+X">+X</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {[['wallMountWidth', 'Width (m)', wallMountWidth, setWallMountWidth], ['wallMountHeight', 'Height (m)', wallMountHeight, setWallMountHeight], ['wallMountDepth', 'Depth (m)', wallMountDepth, setWallMountDepth], ['wallMountOffset', 'Wall gap (m)', wallMountOffset, setWallMountOffset]].map(([key, label, value, setter]) => (
                  <label key={key} className="text-[10px] text-slate-500 dark:text-slate-400">{label}<input type="number" min="0" step="0.01" value={value} onChange={(event) => setter(event.target.value)} placeholder="Auto" className="mt-1 w-full text-xs px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200" /></label>
                ))}
              </div>
              <p className="text-[9px] leading-4 text-slate-500 dark:text-slate-400">Dimensions are optional. The GLB's measured bounds are used when these values are blank. The default pivot is the model centre.</p>
            </>
          )}
        </section>
        {placementSurface === 'surface' && (
          <section className="rounded-xl border border-sky-200 bg-sky-50/70 p-3 space-y-3 dark:border-sky-500/20 dark:bg-sky-500/5">
            <div>
              <p className="text-xs font-bold text-slate-800 dark:text-slate-100">Ceiling mounting setup</p>
              <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">Place the fixture on the underside of a ceiling. Axis settings let the editor orient different GLB exports correctly.</p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-[10px] text-slate-500 dark:text-slate-400">Local mounting axis
                <select value={ceilingMountAxis} onChange={(event) => setCeilingMountAxis(event.target.value)} className="mt-1 w-full text-xs px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
                  {['+Y','-Y','+X','-X','+Z','-Z'].map((axis) => <option key={axis} value={axis}>{axis}</option>)}
                </select>
              </label>
              <label className="text-[10px] text-slate-500 dark:text-slate-400">Local length axis
                <select value={ceilingLengthAxis} onChange={(event) => setCeilingLengthAxis(event.target.value)} className="mt-1 w-full text-xs px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
                  {['+X','-X','+Z','-Z'].map((axis) => <option key={axis} value={axis}>{axis}</option>)}
                </select>
              </label>
              <label className="text-[10px] text-slate-500 dark:text-slate-400">Fixture depth (m)
                <input type="number" min="0" step="0.01" value={ceilingMountDepth} onChange={(event) => setCeilingMountDepth(event.target.value)} placeholder="Auto from GLB" className="mt-1 w-full text-xs px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900" />
              </label>
              <label className="text-[10px] text-slate-500 dark:text-slate-400">Ceiling gap (m)
                <input type="number" min="0" step="0.005" value={ceilingMountOffset} onChange={(event) => setCeilingMountOffset(event.target.value)} className="mt-1 w-full text-xs px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900" />
              </label>
            </div>
            <p className="text-[9px] leading-4 text-slate-500 dark:text-slate-400">The fixture is centre-pivoted. Its mounting axis is aligned toward the ceiling; its length axis is aligned along the ceiling plane.</p>
          </section>
        )}
        <div>
          <label className="text-[10px] text-slate-500 dark:text-slate-400 block mb-1">Attributes (JSON)</label>
          <textarea value={attributes} onChange={e => setAttributes(e.target.value)} rows={3}
            className="w-full text-xs px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 outline-none focus:border-indigo-400 resize-none font-mono" />
        </div>
        <label className="flex items-center gap-2 cursor-pointer select-none">
          <input type="checkbox" checked={isActive} onChange={e => setIsActive(e.target.checked)}
            className="w-3.5 h-3.5 rounded accent-indigo-600" />
          <span className="text-xs text-slate-600 dark:text-slate-400">Active (visible in catalog)</span>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-[10px] text-slate-500 dark:text-slate-400 block mb-1">
              Thumbnail {initial ? '(blank = keep current)' : '(optional)'}
            </label>
            <input type="file" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" onChange={e => handleThumbnailChange(e.target.files?.[0] || null)}
              className="w-full text-xs text-slate-600 dark:text-slate-400 file:mr-2 file:py-1 file:px-2 file:rounded file:border-0 file:text-xs file:bg-indigo-50 file:text-indigo-700 cursor-pointer" />
            {generatingThumb && (
              <div className="mt-1 flex items-center gap-1 text-[10px] text-indigo-500">
                <Loader2 className="w-3 h-3 animate-spin" /> Generating preview...
              </div>
            )}
            {thumbnailPreview && !generatingThumb && (
              <div className="mt-1 relative w-12 h-12">
                <img src={thumbnailPreview} alt="preview" className="w-12 h-12 object-cover rounded border border-slate-200 dark:border-slate-700" />
                <span className="absolute -top-1 -right-1 bg-indigo-500 rounded-full p-0.5"><Sparkles className="w-2 h-2 text-white" /></span>
              </div>
            )}
            {initial?.thumbnail_url && !thumbnailPreview && (
              <img src={assetUrl(initial.thumbnail_url)} alt="current" className="mt-1 w-12 h-12 object-cover rounded border border-slate-200 dark:border-slate-700" />
            )}
          </div>
          <div>
            <label className="text-[10px] text-slate-500 dark:text-slate-400 block mb-1">
              Model (.ifc or .glb) {initial ? '(blank = keep current)' : '*'} <span className="text-slate-400">max 400MB</span>
            </label>
            <input type="file" accept=".ifc,.glb" onChange={e => handleModelChange(e.target.files?.[0] || null)}
              className="w-full text-xs text-slate-600 dark:text-slate-400 file:mr-2 file:py-1 file:px-2 file:rounded file:border-0 file:text-xs file:bg-indigo-50 file:text-indigo-700 cursor-pointer" />
            {initial?.model_url && !modelFile && (
              <p className="mt-1 text-[10px] text-slate-400 font-mono truncate">{initial.model_url}</p>
            )}
          </div>
        </div>
        <div className="flex gap-2 pt-1">
          <button type="submit" disabled={saving || generatingThumb}
            className="flex-1 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold rounded-lg transition-colors flex items-center justify-center gap-1.5">
            {saving && <Loader2 className="w-3 h-3 animate-spin" />}
            {uploadProgress || (initial ? 'Save Changes' : 'Create Item')}
          </button>
          <button type="button" onClick={onCancel}
            className="px-4 py-2 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-400 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors">
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}

function ItemCard({ item, onEdit, onDelete, onToggle }) {
  const [imgFailed, setImgFailed] = useState(false);
  const rgb = item.color_rgb;
  const colorStyle = Array.isArray(rgb)
    ? { backgroundColor: `rgb(${Math.round(rgb[0]*255)},${Math.round(rgb[1]*255)},${Math.round(rgb[2]*255)})` }
    : {};

  return (
    <div className={`border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden bg-white dark:bg-slate-900 group transition-opacity ${item.is_active ? 'opacity-100' : 'opacity-50'}`}>
      <div className="w-full h-28 bg-slate-100 dark:bg-slate-800 relative overflow-hidden">
        {item.thumbnail_url && !imgFailed ? (
          <img src={assetUrl(item.thumbnail_url)} alt={item.name} onError={() => setImgFailed(true)} className="w-full h-full object-cover" />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-slate-300 dark:text-slate-600">
            {item.file_type === 'glb' ? <FileBox className="w-8 h-8" /> : <Box className="w-8 h-8" />}
          </div>
        )}
        {!item.is_active && (
          <span className="absolute top-2 left-2 text-[9px] font-bold px-1.5 py-0.5 rounded uppercase bg-amber-500 text-white">inactive</span>
        )}
        <span className={`absolute top-2 right-2 text-[9px] font-bold px-1.5 py-0.5 rounded uppercase ${item.file_type === 'glb' ? 'bg-violet-600 text-white' : 'bg-indigo-600 text-white'}`}>
          {item.file_type}
        </span>
        <div className="absolute inset-0 bg-slate-900/60 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2">
          <button onClick={() => onToggle(item)} className={`p-2 rounded-lg transition-colors ${
            item.is_active
              ? 'bg-white/90 hover:bg-amber-50 text-amber-600'
              : 'bg-amber-500/90 hover:bg-amber-600 text-white'
          }`} title={item.is_active ? 'Deactivate' : 'Activate'}>
            <Power className="w-3.5 h-3.5" />
          </button>
          <button onClick={() => onEdit(item)} className="p-2 bg-white/90 hover:bg-white rounded-lg text-slate-700 transition-colors" title="Edit">
            <Pencil className="w-3.5 h-3.5" />
          </button>
          <button onClick={() => onDelete(item)} className="p-2 bg-white/90 hover:bg-rose-50 rounded-lg text-rose-600 transition-colors" title="Delete">
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
      <div className="px-3 py-2 flex items-center gap-2">
        {item.file_type !== 'glb' && <span className="w-3 h-3 rounded-full border border-slate-200 dark:border-slate-600 shrink-0" style={colorStyle} />}
        <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 truncate flex-1">{item.name}</span>
      </div>
      {item.attributes && Object.keys(item.attributes).length > 0 && (
        <div className="px-3 pb-2 flex flex-wrap gap-1">
          {Object.entries(item.attributes).slice(0, 3).map(([k, v]) => (
            <span key={k} className="text-[9px] bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 px-1.5 py-0.5 rounded font-mono">{k}: {String(v)}</span>
          ))}
        </div>
      )}
    </div>
  );
}

export function AdminItemsPanel({ categoryId, categories, onRefresh }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingItem, setEditingItem] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const fetchItems = useCallback(async () => {
    if (!categoryId) { setItems([]); return; }
    setLoading(true);
    try {
      const res = await fetch(`${API}/api/admin/items?category_id=${categoryId}`);
      setItems(await res.json());
    } catch (err) {
      console.error('[Admin] Failed to fetch items:', err);
    } finally {
      setLoading(false);
    }
  }, [categoryId]);

  useEffect(() => { fetchItems(); }, [fetchItems]);

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await fetch(`${API}/api/admin/items/${deleteTarget.id}`, { method: 'DELETE' });
      fetchItems();
      setDeleteTarget(null);
    } catch (err) {
      console.error('[Admin] Delete item failed:', err);
    } finally {
      setDeleting(false);
    }
  };

  const handleToggle = async (item) => {
    try {
      await fetch(`${API}/api/admin/items/${item.id}/toggle`, { method: 'PATCH' });
      fetchItems();
    } catch (err) {
      console.error('[Admin] Toggle item failed:', err);
    }
  };

  const handleSaved = () => { setShowForm(false); setEditingItem(null); fetchItems(); };
  const selectedCategoryName = categories.find(c => c.id === categoryId)?.name;

  if (!categoryId) {
    return <div className="flex items-center justify-center h-full text-slate-400 text-sm">← Select a category to manage its items</div>;
  }

  return (
    <div className="p-6">
      <div className="flex items-center justify-between mb-5">
        <div>
          <h2 className="text-base font-bold text-slate-800 dark:text-white">{selectedCategoryName}</h2>
          <p className="text-xs text-slate-400 mt-0.5">{items.length} item{items.length !== 1 ? 's' : ''}</p>
        </div>
        <button onClick={() => { setEditingItem(null); setShowForm(s => !s); }}
          className="flex items-center gap-1.5 px-3 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer">
          <Plus className="w-3.5 h-3.5" /> Add Item
        </button>
      </div>
      {(showForm || editingItem) && (
        <ItemForm initial={editingItem} categories={categories} categoryId={categoryId}
          onSave={handleSaved} onCancel={() => { setShowForm(false); setEditingItem(null); }} />
      )}
      {loading ? (
        <div className="flex items-center justify-center h-32 text-slate-400 gap-2">
          <Loader2 className="w-4 h-4 animate-spin" /><span className="text-xs">Loading items...</span>
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center justify-center h-32 text-slate-400 gap-2">
          <Box className="w-8 h-8 opacity-30" />
          <p className="text-xs">No items yet. Click "Add Item" to upload one.</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
          {items.map(item => (
            <ItemCard key={item.id} item={item}
              onEdit={item => { setEditingItem(item); setShowForm(false); }}
              onDelete={setDeleteTarget}
              onToggle={handleToggle}
            />
          ))}
        </div>
      )}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 p-6 w-80">
            <p className="text-sm font-bold text-slate-800 dark:text-white mb-2">Delete "{deleteTarget.name}"?</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">This removes the item from the catalog. The model file on disk is not deleted.</p>
            <div className="flex gap-2">
              <button onClick={() => setDeleteTarget(null)} className="flex-1 py-2 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-slate-600 dark:text-slate-400 hover:bg-slate-50 transition-colors">Cancel</button>
              <button onClick={handleDelete} disabled={deleting} className="flex-1 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold transition-colors flex items-center justify-center gap-1">
                {deleting && <Loader2 className="w-3 h-3 animate-spin" />} Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
