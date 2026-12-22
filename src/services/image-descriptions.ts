import type { AppConfig } from '../config.js';
import type { ImageDescriptionStats } from '../types.js';

/** Whether images are described, and why not when the setting asks for it. They use the ENRICH_* model. */
export function imageDescriptionSettings(
  config: Pick<AppConfig, 'enrichment'>
): Pick<ImageDescriptionStats, 'enabled' | 'disabledReason' | 'model'> {
  const { enabled, describeImages, disabledReason, model } = config.enrichment;
  return {
    enabled: enabled && describeImages,
    disabledReason: describeImages && !enabled ? (disabledReason ?? 'ENRICH_ENABLED is not true') : null,
    model: model || null,
  };
}
