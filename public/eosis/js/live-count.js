import { adminRpc } from './admin-api.js';
import { loadBranding } from './branding.js';
import { escapeHtml } from './utils.js';

const candidatesElement = document.getElementById('liveCandidates');
const errorElement = document.getElementById('liveError');
let refreshing = false;
const expandedCandidates = new Set();

function toggleCandidateCard(card) {
  const key = card.dataset.candidateKey;
  if (!key) return;

  const expanded = !expandedCandidates.has(key);
  if (expanded) expandedCandidates.add(key);
  else expandedCandidates.delete(key);

  card.setAttribute('aria-expanded', String(expanded));
  card.setAttribute(
    'aria-label',
    `${expanded ? 'Sembunyikan' : 'Tampilkan'} hasil pasangan kandidat ${card.dataset.candidateName}`
  );
  card.querySelector('.live-count-details').hidden = !expanded;
}

candidatesElement.addEventListener('click', event => {
  const card = event.target.closest('[data-candidate-key]');
  if (card) toggleCandidateCard(card);
});

candidatesElement.addEventListener('keydown', event => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  const card = event.target.closest('[data-candidate-key]');
  if (!card) return;
  event.preventDefault();
  toggleCandidateCard(card);
});

async function refreshLiveCount() {
  if (refreshing) return;
  refreshing = true;
  try {
    const [{ data, error }, settings] = await Promise.all([
      adminRpc('get_public_eosis_live_count'),
      loadBranding()
    ]);
    if (error) throw error;
    if (!data || !Array.isArray(data.candidates)) {
      throw new Error('Data live count dari database tidak valid.');
    }

    document.getElementById('liveStatus').textContent = data.pemilihan_aktif
      ? 'Pemilihan berlangsung'
      : 'Pemilihan ditutup';
    document.getElementById('liveStatus').className = `status-pill ${data.pemilihan_aktif ? 'open' : 'closed'}`;
    document.getElementById('totalVotes').textContent = Number(data.total_suara || 0).toLocaleString('id-ID');
    document.getElementById('lastUpdated').textContent = data.checked_at
      ? `Diperbarui ${new Date(data.checked_at).toLocaleTimeString('id-ID')}`
      : 'Data terbaru';

    const total = Number(data.total_suara || 0);
    const candidates = data.candidates;
    candidatesElement.innerHTML = candidates.length
      ? candidates.map(candidate => {
        const votes = Math.max(0, Number(candidate.total_suara) || 0);
        const percentage = total > 0 ? Math.min(100, votes / total * 100) : 0;
        const name = `${candidate.nama_ketua || ''} & ${candidate.nama_wakil || ''}`.trim();
        const key = String(candidate.no_urut);
        const expanded = expandedCandidates.has(key);
        const photoUrl = typeof candidate.foto_url === 'string' ? candidate.foto_url.trim() : '';
        const safePhotoUrl = /^https:\/\//i.test(photoUrl)
          || /^data:image\/(?:png|jpe?g|webp);base64,/i.test(photoUrl)
          ? photoUrl
          : '';
        return `<article class="panel live-count-card" tabindex="0" role="button"
          data-candidate-key="${escapeHtml(key)}" data-candidate-name="${escapeHtml(name)}"
          aria-expanded="${expanded}" aria-label="${expanded ? 'Sembunyikan' : 'Tampilkan'} hasil pasangan kandidat ${escapeHtml(name)}">
          <span class="live-count-number">NOMOR URUT ${escapeHtml(candidate.no_urut)}</span>
          <div class="live-count-visual">
            ${safePhotoUrl
              ? `<img src="${escapeHtml(safePhotoUrl)}" alt="Foto pasangan kandidat nomor ${escapeHtml(candidate.no_urut)}">`
              : `<span aria-hidden="true">${escapeHtml(candidate.no_urut)}</span>`}
          </div>
          <h2>${escapeHtml(name)}</h2>
          <p class="live-count-hint">Klik atau tekan Enter untuk melihat hasil anonim</p>
          <div class="live-count-details"${expanded ? '' : ' hidden'}>
            <strong class="live-count-votes">${votes.toLocaleString('id-ID')} <small>suara</small></strong>
            <div class="live-count-bar" role="progressbar" aria-label="Persentase perolehan ${escapeHtml(name)}" aria-valuenow="${percentage.toFixed(1)}" aria-valuemin="0" aria-valuemax="100">
              <span style="width:${percentage.toFixed(1)}%"></span>
            </div>
            <p>${percentage.toLocaleString('id-ID', { maximumFractionDigits: 1 })}% dari suara masuk</p>
          </div>
        </article>`;
      }).join('')
      : '<div class="panel live-count-empty">Belum ada kandidat yang terdaftar.</div>';
    errorElement.textContent = '';
  } catch (error) {
    errorElement.textContent = error instanceof Error ? error.message : String(error);
    if (!candidatesElement.childElementCount) {
      candidatesElement.innerHTML = '<div class="panel live-count-empty">Data live count belum tersedia.</div>';
    }
  } finally {
    refreshing = false;
  }
}

document.getElementById('fullscreenBtn').addEventListener('click', async () => {
  if (document.fullscreenElement) {
    await document.exitFullscreen();
  } else {
    await document.documentElement.requestFullscreen();
  }
});

void refreshLiveCount();
window.setInterval(() => void refreshLiveCount(), 5000);
