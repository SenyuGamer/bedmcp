// "execute as @e[...] run scriptevent bedmcp:inspect <nonce>" prints one line of details per entity.
import { system } from '@minecraft/server';

const round = (n) => Math.round(n * 100) / 100;

function details(e) {
  const has = (c) => { try { return e.getComponent(c); } catch { return undefined; } };
  const out = { type: e.typeId, id: e.id, pos: [e.location.x, e.location.y, e.location.z].map(round) };
  if (e.nameTag) out.name = e.nameTag;
  const health = has('minecraft:health');
  if (health) out.health = [round(health.currentValue), round(health.effectiveMax)];
  for (const c of ['color', 'color2', 'variant', 'mark_variant', 'skin_id']) {
    const v = has('minecraft:' + c);
    if (v) out[c] = v.value;
  }
  for (const c of ['is_baby', 'is_tamed', 'is_sheared', 'is_saddled', 'is_ignited', 'onfire']) if (has('minecraft:' + c)) out[c] = true;
  const tags = e.getTags();
  if (tags.length) out.tags = tags;
  const effects = e.getEffects().map((f) => f.typeId);
  if (effects.length) out.effects = effects;
  const props = e.getDynamicPropertyIds();
  if (props.length) out.dynamic = Object.fromEntries(props.slice(0, 20).map((k) => [k, e.getDynamicProperty(k)]));
  return out;
}

system.afterEvents.scriptEventReceive.subscribe(({ id, message, sourceEntity }) => {
  if (id !== 'bedmcp:inspect' || !sourceEntity?.isValid) return;
  let data;
  try { data = details(sourceEntity); } catch (error) { data = { id: sourceEntity.id, error: String(error) }; }
  console.warn(`bedmcp-inspect ${message} ${JSON.stringify(data)}`);
}, { namespaces: ['bedmcp'] });
