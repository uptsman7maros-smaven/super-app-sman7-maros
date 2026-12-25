-- Align the built-in Nota Pesanan with the approved school document layout.
-- Only replace the untouched original built-in template; preserve admin edits.

update public.lpj_document_templates
set html_content = $lpj_np$
<div class="lpj-np-frame">
  <div class="lpj-np-header">{{kop_sekolah_np}}</div>
  <div class="lpj-np-title">N O T A&nbsp;&nbsp; P E S A N A N</div>
  <div class="lpj-np-number lpj-np-red">{{np_number}}</div>

  <div class="lpj-np-parties">
    <span>Dari</span><span>:</span><span>Penanggungjawab Dana BOSP {{nama_sekolah}}</span>
    <span>Alamat</span><span>:</span><span>{{alamat_sekolah}}</span>
    <div class="lpj-np-recipient">
      <strong>Kepada Yth.</strong><span>:</span>
      <div class="lpj-np-recipient-details lpj-np-red">
        <strong>{{nama_rekanan}}</strong><br>
        {{alamat_rekanan}}<br>
        HP. {{hp_rekanan}}
      </div>
    </div>
  </div>

  <p class="lpj-np-body">
    Kiranya dapat melayani Nota Pesanan Belanja
    <strong class="lpj-np-red">{{keterangan_paket}}</strong>
    pada Sub Kegiatan <strong class="lpj-np-red">{{sub_kegiatan}}</strong>
    untuk Kegiatan <strong class="lpj-np-red">{{kegiatan}}</strong>
    sesuai kebutuhan sebagai berikut:
  </p>

  <table class="lpj-np-items">
    <thead>
      <tr><th>No.</th><th>Jenis Barang</th><th>Jumlah</th><th>Satuan</th><th></th></tr>
    </thead>
    <tbody>{{tabel_barang_singkat}}</tbody>
  </table>

  <p class="lpj-np-closing">Demikian Nota Pesanan ini, untuk dilaksanakan sebagaimana mestinya.</p>

  <div class="lpj-np-signature">
    <div class="lpj-np-signature-date">Mallawa, <span class="lpj-np-red">{{tanggal_nota}}</span></div>
    <div class="lpj-np-signature-title">{{jabatan_penanggungjawab}} {{nama_sekolah}}</div>
    <strong class="lpj-np-signer">{{nama_penanggungjawab}}</strong>
    <div class="lpj-np-signer-nip">NIP. {{nip_penanggungjawab}}</div>
  </div>
</div>
$lpj_np$,
    updated_at = now()
where code = 'NP'
  and is_builtin
  and html_content = '<div class="lpj-letterhead">{{kop_sekolah}}</div><h3 style="text-align:center">NOTA PESANAN</h3><p>{{np_number}}</p><table class="lpj-table"><thead><tr><th>No</th><th>Jenis Barang</th><th>Jumlah</th><th>Satuan</th></tr></thead><tbody>{{tabel_barang_singkat}}</tbody></table><div style="margin-top:24px;text-align:right"><p>{{nama_penanggungjawab}}</p><br><strong>{{nama_penanggungjawab}}</strong><br>NIP. {{nip_penanggungjawab}}</div>';

notify pgrst, 'reload schema';
