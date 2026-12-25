// Match individual Studio requests only. The caller can navigate to a known
// workspace. Pairing, trust changes and queue operations remain in their own UI.
const destinations=[
  ['phone','Phone',/^(?:phone(?: remote)?|studio remote|remote|pairing|ponsel|hp|koneksi hp)$/],
  ['director','Director',/^(?:director|sutradara)$/],
  ['queue','Generation queue',/^(?:(?:render|job|generation) queue|queue|queued jobs|antrian|antrean)(?: render)?$/],
  ['models','Models',/^(?:models|model settings|model manager|pengaturan model|daftar model)$/],
  ['image','Image',/^(?:image|images|gambar|foto)$/],
  ['video','Video',/^video$/],
  ['audio','Audio',/^(?:audio|sound|suara)$/],
  ['library','Library',/^(?:library|history|generation history|riwayat|galeri|pustaka)$/],
  ['workflow','Workflow',/^(?:workflow|comfy ?ui(?: workflow)?)$/],
  ['language','Language models',/^(?:language models?|(?:chat |llm |chat model |language model |chat language model )settings|chat models|chat language models|local llms?|llms?|model bahasa|pengaturan (?:chat|llm|model bahasa))$/]
];
const phone=/\b(?:phones?|smartphones?|iphones?|android|ios|hp|ponsel|handphone|telepon|studio remote|phone remote)\b/;
const connect=/^(?:connect|pair|link|hubungkan|sambungkan|pasangkan|tautkan) (?:to )?(?:(?:my|a|the|this|an|new) )?(?:(?:android|ios) )?(?:phone|smartphone|iphone|android|ios|hp|ponsel|handphone|telepon)(?: (?:saya|aku|ini|baru))?(?: (?:with|to|ke|dengan) (?:(?:my|this|the) )?(?:generation studio|studio|computer|desktop|pc|laptop|komputer)(?: ini)?)?$/;
const idWords=/\b(?:buka(?:kan)?|tolong|tampilkan|sambung(?:kan)?|hubung(?:kan)?|konek(?:si)?|pasang(?:kan)?|tautkan|bagaimana|gimana|cara|bisa|saya|aku|hp|ponsel|handphone|telepon|privasi|bantu|mana|hapus|perangkat|pengaturan|antrean|antrian|riwayat|galeri|gambar|suara)\b/;
const controls={
  director:['Add or arrange shots in Director. Use Review shot to check a shot before you queue it.','Tambahkan atau susun adegan di Director. Pilih Review shot untuk memeriksa adegan sebelum masuk antrean.'],
  queue:['Open the generation queue to see running and waiting jobs. Use Cancel for an active job or Remove for a waiting job.','Lihat proses yang berjalan dan menunggu di Generation queue. Pembatalan tersedia di sana.'],
  models:['Choose Scan models to check your installed image and video models. For sound, go to Audio and select Rescan.','Pilih Scan models untuk memeriksa model gambar dan video. Untuk suara, buka Audio dan pilih Rescan.'],
  image:['Use Image to start from text or edit an attached picture.','Gunakan Image untuk membuat gambar dari teks atau mengedit gambar terlampir.'],
  video:['Use Video for text, frames or Omni references. Available modes depend on the selected model.','Gunakan Video untuk teks, bingkai, atau referensi Omni. Mode yang tersedia bergantung pada model.'],
  audio:['In Audio, choose a model and duration, then describe the sound.','Di Audio, pilih model dan durasi, lalu jelaskan suara yang diinginkan.'],
  library:['Find images, videos and audio in Library. Choose Show library, then Expand to search or filter by type.','Temukan gambar, video dan audio di Library. Pilih Show library lalu Expand untuk mencari atau menyaring jenis media.'],
  workflow:['Workflow takes you to ComfyUI.','Workflow membuka ComfyUI.'],
  language:['In Language models, choose Scan installed models while the queue is idle, then select a model and profile.','Di Language models, pilih Scan installed models saat antrean kosong, lalu pilih model dan profil.']
};

function phoneHelp(text,id){
  if(/\b(?:privacy|private mode|hide|previews?|thumbnails?|privasi|sembunyikan|pratinjau)\b/.test(text))
    return id?'Privasi ponsel terpisah dari desktop dan aktif secara bawaan. Pilih Show previews untuk lampiran atau Show di My jobs untuk satu hasil. Hide all menutup semua pratinjau.':
      'Phone privacy starts on and is separate from desktop Privacy. Use Show previews for attachments or Show in My jobs for one result. Hide all covers them again.';
  if(/\b(?:remove|unpair|forget|revoke|lost|stolen|hapus|lupa(?:kan)?|hilang|cabut)\b/.test(text))
    return id?'Di Phone, cari ponsel di Trusted devices lalu pilih Remove. Dari ponsel, buka Device lalu pilih Forget this computer.':
      'In Phone, find the phone under Trusted devices and choose Remove. From the phone, use Device → Forget this computer. Queued jobs can still finish.';
  if(/\b(?:turn off|disable|disconnect|stop|nonaktifkan|matikan|putuskan)\b/.test(text))
    return id?'Di Phone, pilih Turn off untuk menghentikan akses jarak jauh. Pilih Remove untuk mencabut akses satu ponsel.':
      'Choose Turn off in Phone to stop remote access while keeping trusted devices. To revoke one phone, choose Remove beside its name.';
  if(/\b(?:download|save|unduh|simpan)\b/.test(text))
    return id?'Di ponsel, buka My jobs lalu pilih Download untuk berkas asli. Phone copy membuat salinan gambar atau video yang lebih kecil saat Studio sedang tidak sibuk.':
      'On the phone, open My jobs and choose Download for the original. Phone copy can make a smaller image or video while Studio is idle.';
  if(/\b(?:away|outside|vpn|cellular|mobile data|internet|different (?:network|wi fi)|luar rumah|jarak jauh|data seluler)\b/.test(text))
    return id?'Hubungkan kedua perangkat ke VPN pribadi yang sama. Di Phone, pilih alamat VPN komputer sebelum memasangkan perangkat. Biarkan Studio dan VPN aktif. Jangan buka port publik.':
      'Join both devices to the same private VPN. Under Phone, select the computer’s VPN address before pairing. Leave Studio and the VPN running. Keep the ports private.';
  if(/\b(?:cannot|can'?t|won'?t|unable|not working|fail(?:ed|ing)?|trouble|error|tidak bisa|gagal|bermasalah)\b/.test(text))
    return id?'Pastikan komputer dan ponsel berada di jaringan privat yang sama. Di Phone, pilih Rescan dan periksa alamat, lalu Enable remote. Jika kode kedaluwarsa, pilih Pair a phone untuk membuat kode baru.':
      'Check that both devices share the same private network. In Phone, use Rescan to check the address, then Enable remote. For an expired code, choose Pair a phone again. Verify the certificate before pairing.';
  if(/\b(?:reconnect|again|already paired|every time|lagi|otomatis|ulang)\b/.test(text))
    return id?'Pilih alamat privat yang sama di Phone dan aktifkan Enable remote. Gunakan alamat tersimpan pada peramban yang sama di ponsel. Untuk memulai otomatis, pilih Reconnect when Studio opens.':
      'Use the same private address in Phone and choose Enable remote. Open your bookmark in the paired phone browser. For automatic startup, select Reconnect when Studio opens.';
  return id?'Hubungkan keduanya ke Wi-Fi tepercaya yang sama. Di Phone, pilih alamat komputer di Private network, lalu Enable remote → Pair a phone. Pindai QR atau masukkan kode 8 digit. Cocokkan sidik jari sertifikat di Verify certificate, lalu pilih Request access di ponsel. Pilih Approve hanya jika 6 digit di kedua layar sama.':
    'Use the same trusted Wi-Fi. In Phone, select your computer’s private address, then Enable remote → Pair a phone. Scan the QR or use the eight-digit code. Match the certificate fingerprint under Verify certificate, then tap Request access on your phone. Approve only if the six digits match on both screens.';
}

export function workspaceAction(question){
  if(typeof question!=='string')return null;
  const text=question.toLowerCase().replace(/[’]/g,"'").replace(/wi[-‑]fi/g,'wi fi').replace(/\s+/g,' ').trim()
    .replace(/^(?:hi|hello|hey|halo|hai|ok|okay|oke)\b[,.! ]*/,'').replace(/[.?! ]+$/,'');
  if(!text||/\b(?:don't|do not|never|jangan|tanpa buka|without opening)\b/.test(text))return null;
  const id=idWords.test(text);
  function answer(target,open){
    const name=destinations.find(d=>d[0]===target)[1];
    return {target,open,label:(id?'Buka ':'Open ')+name,
      text:target==='phone'?phoneHelp(text,id):controls[target][id?1:0]};
  }
  const request=text.replace(/^(?:(?:can|could|would|will) you |(?:bisa|boleh)(?:kah)? (?:kamu )?)?(?:please |tolong )?/,'')
    .replace(/,? (?:please|now|sekarang|dong)$/,'');
  const nav=request.match(/^(open|show(?: me)?|take me to|go to|switch to|navigate to|buka(?:kan)?|tampilkan|pindah ke|masuk ke|how (?:do i|can i|to) (?:open|use|access)|where (?:is|are|can i find)|how (?:does|do)|help (?:me )?(?:with|using)|di mana|dimana|(?:bagaimana|gimana) cara (?:membuka|pakai|menggunakan)|cara (?:buka|pakai|menggunakan)) (.+)$/);
  if(nav){
    const name=nav[2].replace(/^(?:the |my )?(?:studio |tab |editor )?/,'').replace(/ (?:workspace|panel|screen|editor|tab|work|menu)$/,'');
    const page=destinations.find(([, , pattern])=>pattern.test(name));
    if(page){
      const open=/^(?:open|show|take|go|switch|navigate|buka|tampilkan|pindah|masuk)/.test(nav[1]);
      return answer(page[0],open);
    }
  }
  if(connect.test(request))return answer('phone',true);
  // Keep device nouns in creative briefs, scripts and ordinary conversation out of the router.
  if(/^(?:help (?:me )?(?:with |using )?(?:my |the )?(?:phone|iphone|android|phone remote)|phone help|phone pairing|pairing help|help with pairing|how (?:do i|to|can i) pair (?:a )?device)$/.test(request))return answer('phone',false);
  if(!phone.test(request)||/\b(?:headphones?|tv|earbuds?|speaker|car|watch|printer|camera|television)\b/.test(request)||/\b(?:make|create|generate|render|draw|story|storyboard|script|scene|prompt|cinematic|buatkan|bikin|cerita|adegan|naskah)\b/.test(request))return null;
  const topic=/\b(?:connect|connected|connecting|connection|pair|pairing|link|setup|set up|remote|qr|pairing code|vpn|reconnect|disconnect|unpair|forget|remove|revoke|trusted|turn off|disable|approve|lost|stolen|privacy|previews?|thumbnails?|download|hubung(?:kan)?|menghubungkan|sambung(?:kan)?|menyambungkan|koneksi|konek|pasang(?:kan)?|memasangkan|privasi|hapus|cabut|matikan|putuskan|unduh|hilang)\b/;
  if(topic.test(request)&&/^(?:how|where|why|what|help|can|could|do|does|is|my|i|phone|android|iphone|remote|privacy|pair|connect|disconnect|unpair|remove|forget|revoke|turn off|disable|approve|set up|enable|show|hide|bantu|bagaimana|gimana|cara|saya|aku|hp|ponsel|hapus|matikan|putuskan|hubungkan|sambungkan|pasangkan)\b/.test(request))
    return answer('phone',false);
  return null;
}
