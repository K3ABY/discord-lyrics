(() => {
  const SEND_INTERVAL_MS = 1000;
  let lastWasActive = false;

  function isYouTubeMusicHost() {
    return location.hostname === 'music.youtube.com';
  }

  function isAdPlaying() {
    const player = document.querySelector('.html5-video-player');
    if (player && (player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting'))) {
      return true;
    }
    if (document.querySelector('.ytp-ad-player-overlay, .ytp-ad-player-overlay-layout, .ytp-ad-text')) {
      return true;
    }
    return false;
  }

  function detectMusicOnYouTubeWatch(channelName) {
    // 1) เช็ก meta genre จาก YouTube microformat (YouTube ใส่ "Music" ให้คลิปหมวดเพลง)
    const genreMetas = document.querySelectorAll(
      'ytd-player-microformat-renderer meta[itemprop="genre"], meta[itemprop="genre"]'
    );
    for (const meta of genreMetas) {
      const content = meta.getAttribute('content');
      if (content && content.trim().toLowerCase() === 'music') {
        return true;
      }
    }

    // 2) เช็ก JSON-LD ใน microformat
    const ldScripts = document.querySelectorAll('ytd-player-microformat-renderer script[type="application/ld+json"]');
    for (const script of ldScripts) {
      try {
        const parsed = JSON.parse(script.textContent || '{}');
        if (typeof parsed.genre === 'string' && parsed.genre.toLowerCase() === 'music') {
          return true;
        }
      } catch {
        // ignore JSON parse error
      }
    }

    // 3) เช็ก Official Artist Channel (ไอคอนโน้ตเพลง) หรือช่อง "- Topic"
    if (document.querySelector('ytd-watch-metadata .badge-style-type-verified-artist')) {
      return true;
    }
    if (channelName && /-\s*Topic$/i.test(channelName)) {
      return true;
    }

    // 4) เช็กกล่องข้อมูลเพลงในคำอธิบาย (Music in this video)
    if (document.querySelector('ytd-video-description-music-section-renderer')) {
      return true;
    }

    return false;
  }

  function getTrackState() {
    const isYtm = isYouTubeMusicHost();
    if (!isYtm && location.pathname !== '/watch') {
      return { isPlaying: false, isAd: false, isMusic: false };
    }

    const video = document.querySelector('video.html5-main-video') || document.querySelector('video');
    if (!video || !isFinite(video.duration) || video.duration <= 0) {
      return { isPlaying: false, isAd: false, isMusic: false };
    }

    const isAd = isAdPlaying();
    const isPlaying = !video.paused && !video.ended && video.readyState >= 2;
    if (!isPlaying || isAd) {
      return { isPlaying: false, isAd, isMusic: false };
    }

    let videoId = new URLSearchParams(location.search).get('v') || '';
    let title = '';
    let channel = '';
    let thumbnailUrl = '';
    let url = '';
    let isMusic = false;

    if (isYtm) {
      isMusic = true;
      title = document.querySelector('ytmusic-player-bar .title')?.textContent?.trim() || '';
      const bylineLink = document.querySelector('ytmusic-player-bar .byline a');
      if (bylineLink?.textContent) {
        channel = bylineLink.textContent.trim();
      } else {
        const bylineText = document.querySelector('ytmusic-player-bar .byline')?.textContent || '';
        channel = bylineText.split('•')[0].trim();
      }
      const thumbImg = document.querySelector('ytmusic-player-bar img.image');
      if (thumbImg?.src && thumbImg.src.startsWith('http')) {
        // อัปสเกลรูปปกจาก YouTube Music ให้ชัดขึ้น (เช่น w60-h60 -> w544-h544)
        thumbnailUrl = thumbImg.src.replace(/w\d+-h\d+/i, 'w544-h544');
      }
      if (!videoId) {
        const titleLink = document.querySelector('a.ytp-title-link')?.href || '';
        try {
          videoId = new URL(titleLink).searchParams.get('v') || '';
        } catch {
          // ignore
        }
      }
      if (videoId && !videoId.includes('|')) {
        url = `https://music.youtube.com/watch?v=${videoId}`;
        if (!thumbnailUrl) {
          thumbnailUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
        }
      }
      if (!videoId && title) {
        videoId = `${title}|${channel}`;
      }
    } else {
      if (!videoId) {
        return { isPlaying: false, isAd: false, isMusic: false };
      }
      title =
        document.querySelector('ytd-watch-metadata h1 yt-formatted-string, h1.ytd-watch-metadata')?.textContent?.trim() ||
        document.title.replace(/^\(\d+\)\s*/, '').replace(/\s*-\s*YouTube$/, '').trim();
      channel =
        document.querySelector('ytd-watch-metadata ytd-channel-name a, #owner #channel-name a')?.textContent?.trim() || '';
      thumbnailUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
      url = `https://www.youtube.com/watch?v=${videoId}`;
      isMusic = detectMusicOnYouTubeWatch(channel);
    }

    if (!isMusic || !title) {
      return { isPlaying: false, isAd: false, isMusic: false };
    }

    return {
      isPlaying: true,
      isAd: false,
      isMusic: true,
      isYouTubeMusic: isYtm,
      videoId,
      title,
      channel,
      thumbnailUrl,
      url,
      durationMs: Math.round(video.duration * 1000),
      progressMs: Math.round(video.currentTime * 1000),
    };
  }

  function sendState() {
    const payload = getTrackState();
    const isActive = Boolean(payload.isPlaying && payload.isMusic && !payload.isAd);

    if (isActive || lastWasActive) {
      lastWasActive = isActive;
      try {
        chrome.runtime.sendMessage({ type: 'YT_STATE', payload });
      } catch {
        // Extension context invalidated after reload
      }
    }
  }

  setInterval(sendState, SEND_INTERVAL_MS);

  document.addEventListener('yt-navigate-finish', () => {
    setTimeout(sendState, 500);
  });

  window.addEventListener('pagehide', () => {
    if (lastWasActive) {
      lastWasActive = false;
      try {
        chrome.runtime.sendMessage({
          type: 'YT_STATE',
          payload: { isPlaying: false, isAd: false, isMusic: false },
        });
      } catch {
        // ignore
      }
    }
  });
})();
