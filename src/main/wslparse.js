'use strict';

/**
 * Read what WSL actually answered. The exit code is not the verdict: `wsl --status` prints its real
 * status block and still exits 1 on a working install that has no distribution yet, and a list that
 * says "no installed distributions" is an answer, not an error. Kept as its own module so the rules
 * can be tested against real Windows text without a Windows machine.
 */
function interpretWsl(input) {
  const statusCode = input && typeof input.statusCode === 'number' ? input.statusCode : -1;
  const listCode = input && typeof input.listCode === 'number' ? input.listCode : -1;
  const sOut = String((input && input.statusOut) || '');
  const lOut = String((input && input.listOut) || '');
  const out = { enabled: false, defaultVersion: 0, distros: [], noDistros: false, error: '' };

  const statusBlock = /Default Version:\s*\d+/i.test(sOut) || /Default Distribution:/i.test(sOut) || /WSL version:/i.test(sOut);
  const featureOff = /WSL_E_WSL_OPTIONAL_COMPONENT_REQUIRED|optional component|has not been enabled|WSL is not installed|not enabled/i.test(sOut);
  if (statusBlock && !featureOff) {
    out.enabled = true;
    const v = /Default Version:\s*(\d+)/i.exec(sOut);
    if (v) out.defaultVersion = parseInt(v[1], 10) || 0;
  } else if (featureOff) {
    out.enabled = false;
    out.error = 'wsl-not-enabled';
  } else if (statusCode === 0) {
    // The command answered and said nothing we can read (localized text): the answer itself is the proof.
    out.enabled = true;
  } else {
    out.error = 'wsl-status-failed';
  }

  const table = listCode === 0 && /NAME\s+STATE\s+VERSION/i.test(lOut);
  if (table) {
    const lines = lOut.split('\n').map((l) => l.trim()).filter(Boolean);
    const headerAt = lines.findIndex((l) => /NAME\s+STATE\s+VERSION/i.test(l));
    out.distros = lines.slice(headerAt + 1).map((l) => {
      // The default distribution is marked with a star, attached or spaced: "* Debian" / "*Debian".
      // Stripping it after the split threw the whole name away, so the default distro silently vanished.
      const parts = l.replace(/^\*\s*/, '').trim().split(/\s+/);
      return { name: parts[0] || '', state: parts[1] || '', version: parts[2] || '' };
    }).filter((d) => d.name && !/^[-\s]*$/.test(d.name));
  }

  // "no installed distributions" proves two things at once: the feature is there, and nothing is in it.
  out.noDistros = !table && /no installed distributions|no distributions/i.test(lOut);
  if (out.noDistros) {
    out.enabled = true;
    if (out.error === 'wsl-status-failed') out.error = '';
  }
  if (!table && !out.noDistros && listCode !== 0 && !out.error) {
    out.error = /WSL_E_WSL_OPTIONAL_COMPONENT_REQUIRED|optional component|not enabled/i.test(lOut) ? 'wsl-not-enabled' : 'wsl-list-failed';
  }
  return out;
}

/**
 * What stopped a registered distribution from booting. WSL says it in English and with an HResult, and
 * pasting that into a sentence is what made the state line unreadable before.
 */
function classifyFailure(text) {
  const t = String(text || '');
  if (/HCS_E_HYPERV_NOT_INSTALLED|virtualization is not enabled|enablevirtualization|Virtual Machine Platform/i.test(t)) return 'virtualization';
  if (/WSL_E_WSL_OPTIONAL_COMPONENT_REQUIRED|optional component is not enabled/i.test(t)) return 'wsl-not-enabled';
  if (/WSL_E_DISTRO_NOT_FOUND|no such distribution|distribution .* not found/i.test(t)) return 'no-distro';
  return '';
}

/** Windows' own answers about what a virtual machine needs. Each is true, false, or null (unreadable). */
function parseVmPlatform(text) {
  const t = String(text || '').trim();
  if (/^1$/m.test(t)) return true;
  if (/^[23]$/m.test(t)) return false;
  if (/enabled/i.test(t)) return true;
  if (/disabled|absent/i.test(t)) return false;
  return null;
}

function parseVt(text) {
  const t = String(text || '').trim();
  if (/^true$/im.test(t)) return true;
  if (/^false$/im.test(t)) return false;
  return null;
}

/**
 * The one thing that must happen next, from what Windows reported. The component comes first because
 * it is the step the message itself names; firmware virtualization is the one only he can switch on.
 */
function deriveBlocker(input) {
  const i = input || {};
  const failure = classifyFailure(i.failure);
  if (i.vmPlatform === false && i.vtEnabled === false) return 'both';
  if (i.vmPlatform === false) return 'vm-platform';
  if (i.vtEnabled === false) return 'virtualization';
  if (failure === 'wsl-not-enabled') return 'wsl-not-enabled';
  // Windows says both pieces are on, so its own "virtualization is not enabled" message cannot be
  // repeated as the reason: only a hypervisor that is not running explains it, otherwise say so.
  if (i.vmPlatform === true && i.vtEnabled === true) {
    return failure === 'virtualization' && i.hypervisor === false ? 'virtualization' : 'unknown';
  }
  return failure === 'virtualization' ? 'virtualization' : 'unknown';
}

module.exports = { interpretWsl, classifyFailure, parseVmPlatform, parseVt, deriveBlocker };
