/*
 * GBC AI CONCIERGE — 共通チャットUIコンポーネント（STEP03-A、検証用）。
 * 既存のai-business-platform staging Workerをそのまま利用する(新規バックエンドなし)。
 * 将来的に他記事・TPJへ展開する際は、この2ファイル(ai-concierge.css/js)をそのまま読み込むだけでよい設計。
 */
(function () {
  "use strict";

  var API_ENDPOINT = "https://ai-business-platform-production.yotsukura-y.workers.dev/api/chat";
  // STEP04-E-A ■7: 既存のPOST /api/feedback(STEP02-A/B-1から実装済み)をそのまま再利用する。
  // 新規バックエンドエンドポイントの追加ではなく、同じWorker・同じオリジンの既存APIを呼ぶのみ。
  var FEEDBACK_ENDPOINT = API_ENDPOINT.replace(/\/api\/chat$/, "/api/feedback");
  var TURNSTILE_SITE_KEY = "0x4AAAAAAGiiUK3U0ZsMmBjt"; // ai-business-platform-production(GBC AI Concierge Production)用、公開して問題ないサイトキー

  // STEP04-G ■8/■9: 媒体別流入識別(URLパラメータ、許可リスト方式)とGA4イベント送信。
  // ai-business-platform側のsrc/lib/analytics/mediaAttribution.ts・ga4EventSpec.tsと
  // 同じ許可リスト・許可パラメータの考え方をフロントエンド側でも踏襲する(二重実装だが、
  // バックエンドとフロントエンドは別リポジトリ/別言語のため、同じ仕様を両側で保持する設計)。
  // 質問原文・回答原文・音声データ・個人情報・健康情報は一切パラメータに含めない。
  // このページ自体にはGA4計測タグ(gtag)が元々存在しない(STEP03-Aで完全削除済み)ため、
  // 以下のsendGa4Event()は常にno-op(本番GA4へは一切送信されない、安全なモック環境)。
  var ALLOWED_MEDIA_SOURCES = [
    "gbc_website", "tpj", "google_search", "google_business_profile", "instagram",
    "line_official", "poster", "pop", "menu", "business_card", "product_package",
    "flyer", "meeting_material",
  ];
  function resolveTrafficMedium() {
    try {
      var params = new URLSearchParams(window.location.search);
      var raw = (params.get("src") || params.get("medium") || "").trim().toLowerCase();
      if (ALLOWED_MEDIA_SOURCES.indexOf(raw) !== -1) return raw;
    } catch (e) {
      // URLSearchParams非対応等の例外は安全側でunknownにする。
    }
    return "unknown"; // 流入元が確認できない場合は常に"unknown"(推測で分類しない)。
  }
  var TRAFFIC_MEDIUM = resolveTrafficMedium();

  // STEP7補足(P1①): 安全回答(アレルギー・緊急時・生成AI出力防御による差し替え等)に関連する
  // 下記イベントの送信可否は、個別イベントごとの対症療法(特定フィールドのみ削除)ではなく、
  // サーバーの既存判定結果(json.safety_response)をそのまま再利用した共通ゲート
  // (isSafetyContext()/addMessage()のdata-safety-response属性)で一括判定する。
  // gbc_ai_message_sentのみresponse_sourceを"safety"という粗い分類値へ畳み込む既存設計を
  // 維持し(詳細な分類情報は含まない)、それ以外(写真提供・写真読込・評価・関連記事・CTA・
  // Instagram/地図/メニューリンク)は安全回答時にイベント自体を送らない。
  var GA4_ALLOWED_PARAMS = {
    gbc_ai_widget_open: ["lang", "traffic_medium"],
    gbc_ai_message_sent: ["lang", "input_method", "response_source", "traffic_medium"],
    gbc_ai_answer_feedback: ["lang", "rating", "traffic_medium", "link_location"],
    gbc_ai_related_article_click: ["lang", "traffic_medium", "link_location"],
    gbc_ai_menu_link_click: ["lang", "traffic_medium"],
    gbc_ai_reservation_cta_click: ["lang", "traffic_medium", "link_location"],
    gbc_ai_instagram_click: ["lang", "traffic_medium"],
    gbc_ai_maps_click: ["lang", "traffic_medium"],
    // STEP6①(写真表示・クリック効果測定): APIが画像情報を返したこと自体を示す(ブラウザでの
    // 実際の表示とは区別する、下のgbc_ai_photo_load_result参照)。
    gbc_ai_photo_provided: ["lang", "response_source", "taxonomy_id", "image_id", "image_status", "traffic_medium"],
    // image_status: "load_success"|"load_fail"|"displayed"。画像要素ごとに重複送信を防止する
    // (後述のdataset.ga4LoadSent/ga4DisplaySentフラグ)。
    gbc_ai_photo_load_result: ["lang", "image_id", "image_status", "traffic_medium"],
  };
  var ga4WidgetOpenSent = false; // 二重送信防止(ページ内で1回のみ)。
  function sendGa4Event(name, params) {
    if (typeof gtag !== "function") return; // 実GA4タグが無い環境では常にno-op(本番送信なし)。
    var allowed = GA4_ALLOWED_PARAMS[name];
    if (!allowed) return;
    var safeParams = {};
    for (var i = 0; i < allowed.length; i++) {
      var key = allowed[i];
      if (params && Object.prototype.hasOwnProperty.call(params, key)) safeParams[key] = params[key];
    }
    gtag("event", name, safeParams);
  }

  // STEP6①: クリック・評価が発生した要素を含むメッセージバブル(.gbc-msg)の中に、写真カード
  // (.gbc-image-card、renderImageCard()が同じバブル内に挿入する)が存在するかで判定する。
  // 新たな状態管理・DOM属性は追加せず、既存のDOM構造をそのまま参照するのみ。
  function photoLinkLocation(el) {
    if (!el || !el.closest) return "without_photo";
    var msg = el.closest(".gbc-msg");
    if (!msg) return "without_photo";
    return msg.querySelector(".gbc-image-card") ? "with_photo" : "without_photo";
  }

  // STEP7補足(P1①): 安全回答(アレルギー・緊急時・生成AI出力防御による差し替え等、既存の
  // json.safety_responseで判定済みのもの)に関連する分析イベントを、個別イベントごとの
  // 対症療法ではなく共通の1箇所で除外するための判定。addMessage()がAI回答バブル(.gbc-msg)
  // 生成時にdata-safety-response属性へサーバーの判定結果(json.safety_response)をそのまま
  // 保持するため、質問文・回答文・特定キーワードの再判定は一切行わない(既存のレスポンス
  // 構造を再利用するのみ)。属性が明示的に"0"でない限り安全側(=送信しない)に倒す
  // (fail-closed、安全性が判定できない場合に分析情報を送らない設計)。
  function isSafetyContext(el) {
    if (!el || !el.closest) return true;
    var msg = el.closest(".gbc-msg");
    if (!msg) return true;
    return msg.getAttribute("data-safety-response") !== "0";
  }

  // STEP03-D-2■C: 予約導線は許可済み3種(tel/tabelog/instagram)のみをホワイトリストでレンダリングする。
  // hrefはこのオブジェクトの固定値のみを使用し、AIが生成したURLを使うことは一切ない
  // (日英で別URLが必要になった場合もここだけ変更すればよい構造)。
  // STEP04-A-2■4: カラー絵文字を全廃し、単色ラインアイコン(インラインSVG、固定定義のみ)に統一する。
  // AI回答等から動的に生成することは一切なく、ここに列挙した7種のみを使う。
  var ICONS = {
    coffee:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V8Z"/><path d="M17 9.2h1.3a2.3 2.3 0 0 1 0 4.6H17"/><path d="M8 4.2c0 .9-.7 1-.7 2M12.2 4.2c0 .9-.7 1-.7 2"/></svg>',
    menu:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5.8C5.6 4.8 7.7 4.3 12 5.5V18.2c-4.3-1.2-6.4-.7-8 .3V5.8Z"/><path d="M20 5.8c-1.6-1-3.7-1.5-8-.3V18.2c4.3-1.2 6.4-.7 8 .3V5.8Z"/></svg>',
    lounge:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 11V7.5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2V11"/><path d="M4.5 11h15a1.3 1.3 0 0 1 1.3 1.3V16a2 2 0 0 1-2 2H5.2a2 2 0 0 1-2-2v-3.7A1.3 1.3 0 0 1 4.5 11Z"/><path d="M6.5 18v1.8M17.5 18v1.8"/></svg>',
    leaf:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M19 5.2c-7 .2-12.6 4-12.6 10.6 0 1.3.2 2.1.2 2.1s2.3-.3 5-3S19 5.2 19 5.2Z"/><path d="M6.3 18.6c1.8-2.8 3.7-4.8 8.2-8.4"/></svg>',
    dripper:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 6.5h13l-5.6 6.6v4.6a1 1 0 0 1-1.8 0v-4.6L5.5 6.5Z"/><path d="M10 17.7c0 1 .9 1.8 2 1.8s2-.8 2-1.8"/></svg>',
    pin:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s7-6.3 7-11.6A7 7 0 0 0 5 9.4C5 14.7 12 21 12 21Z"/><circle cx="12" cy="9.4" r="2.3"/></svg>',
    calendar_check:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="5.5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3.5v4M16 3.5v4"/><path d="M9 14.6l2 2 4-4.3"/></svg>',
    // STEP04-A-3■3: 常時表示のカテゴリー開閉バー用アイコン(ご相談内容を選ぶ＝一覧、開閉を示すシェブロン)。
    topics:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M5 7h14M5 12h14M5 17h9"/></svg>',
    chevron:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>',
    // STEP04-E-1 ■10: 音声入力ボタン用アイコン(他の線画アイコンと同じ線幅・単色スタイル)。
    mic:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0"/><path d="M12 17.5V21M9 21h6"/></svg>',
  };

  var CTA_DEFS = {
    tel: { hrefJa: "tel:0364470681", hrefEn: "tel:0364470681", labelKey: "cta_tel", external: false },
    tabelog: {
      hrefJa: "https://tabelog.com/tokyo/A1309/A130901/13277423",
      hrefEn: "https://tabelog.com/tokyo/A1309/A130901/13277423",
      labelKey: "cta_tabelog",
      external: true,
    },
    instagram: {
      // STEP03-D-2■3で統一(末尾スラッシュあり、GBC AIコンシェルジュ開発方針の訂正指示に基づく正式URL)。
      hrefJa: "https://www.instagram.com/green.beanscoffee/",
      hrefEn: "https://www.instagram.com/green.beanscoffee/",
      labelKey: "cta_instagram",
      external: true,
    },
  };

  // STEP04-B■5: 予約CTA(CTA_DEFS、カテゴリー11限定)とは別の「一般案内リンク」。
  // サーバー(chat.ts)がjson.linksとしてカテゴリー由来の許可済みID配列のみを返すため、
  // ここでもCTA_DEFSと同じ「IDのみ受信→サーバー側の固定許可リストで解決」の設計を踏襲する
  // (モデルが生成したURL・生HTMLは一切使わない)。予約を暗に促す表現にはしない。
  var LINK_DEFS = {
    maps: {
      hrefJa:
        "https://www.google.com/maps/place/%E3%82%B0%E3%83%AA%E3%83%BC%E3%83%B3%E3%83%93%E3%83%BC%E3%83%B3%E3%82%BA%E3%82%B3%E3%83%BC%E3%83%92%E3%83%BC/@35.677521,139.7052597,17z/data=!3m1!4b1!4m6!3m5!1s0x60188d4404ef151f:0x85142d57557d0f87!8m2!3d35.6775167!4d139.7078346!16s%2Fg%2F11s4ybh4cr?entry=ttu",
      hrefEn:
        "https://www.google.com/maps/place/%E3%82%B0%E3%83%AA%E3%83%BC%E3%83%B3%E3%83%93%E3%83%BC%E3%83%B3%E3%82%BA%E3%82%B3%E3%83%BC%E3%83%92%E3%83%BC/@35.677521,139.7052597,17z/data=!3m1!4b1!4m6!3m5!1s0x60188d4404ef151f:0x85142d57557d0f87!8m2!3d35.6775167!4d139.7078346!16s%2Fg%2F11s4ybh4cr?entry=ttu",
      labelKey: "link_maps",
      external: true,
    },
    menu: {
      hrefJa: "https://greenbeanscoffeeambassador.com/#menu",
      hrefEn: "https://greenbeanscoffeeambassador.com/en/#menu",
      labelKey: "link_menu",
      external: true,
    },
    instagram: {
      hrefJa: "https://www.instagram.com/green.beanscoffee/",
      hrefEn: "https://www.instagram.com/green.beanscoffee/",
      labelKey: "link_instagram",
      external: true,
    },
  };

  // STEP3(ビジュアルコンシェルジュ、画像カード): サーバー(src/lib/imageAssets.ts)が返す
  // json.imageは既に承認済み画像のみに絞られているが、フロントエンド側でも「APIレスポンスを
  // 無条件に信頼しない」方針に従い、ファイル名・displaySettingsの値を再検証してから使う
  // (バックエンド・配信側いずれも承認済み画像のみを許可する多重防御、■8参照)。
  // STEP7補足(P1②): 相対パス("images/")から、サイトルート基準の絶対パス("/images/")へ変更した。
  // STEP8で発見・修正: 相対パス("images/")の問題(埋め込み先ページのURL階層に依存して誤った
  // 場所を指す)は先頭スラッシュの絶対パス("/images/")化だけでは解決しない。"/images/"は
  // "常にオリジンのルートから解決される"が、そのオリジンは「このJSを読み込んだページ自身の
  // オリジン」であり、Workerの配信元(ai-business-platform、本番はCloudflare Workers Static
  // Assets)とは異なる別オリジンである(例: 本番埋め込み先はgbc-fan-site/greenbeanscoffee
  // ambassador.comだが、Workerはai-business-platform-production.<account>.workers.dev等の
  // 別ドメイン)。ルート相対パスのままでは、埋め込み先サイト自身の/images/を参照してしまい
  // 誤動作する。画像は実際にはWorker側(API_ENDPOINTと同一オリジン)で配信されるため、
  // FEEDBACK_ENDPOINTと同じ「API_ENDPOINTのオリジンから導出する」方式に統一する。
  // 画像の読み込みは<img src>によるクロスオリジン取得のため、CORS設定(APIのJSON取得とは
  // 異なりpreflight対象外)は不要(表示のみであればCORSヘッダーなしで正しく動作する)。
  // verify環境はAPI_ENDPOINT自体がwindow.location.originベースのため、この変更後も
  // 常に同一オリジンのまま(ローカル検証環境への挙動変化は無い)。
  var IMAGE_BASE_PATH = API_ENDPOINT.replace(/\/api\/chat$/, "/images/");
  var SAFE_IMAGE_FILE_PATTERN = /^[0-9]{2}-[a-z0-9-]+\.webp$/;
  var VALID_ASPECT_RATIOS = { "16:9": "16 / 9", "4:3": "4 / 3", "3:2": "3 / 2", "1:1": "1 / 1" };
  var VALID_OBJECT_FITS = { cover: true, contain: true };
  var VALID_POSITION_X = { left: true, center: true, right: true };
  var VALID_POSITION_Y = { top: true, center: true, bottom: true };
  var IMAGE_SCALE_MIN = 0.5;
  var IMAGE_SCALE_MAX = 3.0;

  // json.imageを検証し、安全に表示できる場合のみ写真カードのHTMLを返す(該当なし・不正な値は
  // 空文字列を返し、呼び出し元は従来どおりテキストのみの回答になる)。
  var SAFE_IMAGE_ID_PATTERN = /^[a-z0-9-]+$/;

  function renderImageCard(json) {
    var img = json && json.image;
    if (!img || typeof img !== "object") return "";
    var file = typeof img.file === "string" ? img.file : "";
    // パストラバーサル("../"等)・絶対URL・javascript:等の不正スキームの防止: ファイル名は
    // 固定の2桁番号+英数字ハイフン+.webpという厳密なパターンのみ許可する(スラッシュ・コロン・
    // ドット2連続はこの正規表現に一致しないため構造的に拒否される)。
    if (!SAFE_IMAGE_FILE_PATTERN.test(file)) return "";
    // STEP6①: GA4計測(読み込み成否・表示到達)で画像IDを参照するため、検証済みの値のみ
    // data属性に保持する(質問文・回答文等のPIIは一切含まない、画像マスタのimageIdのみ)。
    var imageIdForMetrics = typeof img.imageId === "string" && SAFE_IMAGE_ID_PATTERN.test(img.imageId) ? img.imageId : "";
    var alt = state.lang === "ja" ? img.altJa : img.altEn;
    alt = typeof alt === "string" ? alt : "";
    var ds = img.displaySettings && typeof img.displaySettings === "object" ? img.displaySettings : {};
    // 未定義・不正な値は安全な初期値へフォールバックする(任意のCSS文字列をそのまま適用しない)。
    var aspectRatio = Object.prototype.hasOwnProperty.call(VALID_ASPECT_RATIOS, ds.aspectRatio) || ds.aspectRatio === "original"
      ? ds.aspectRatio
      : "4:3";
    var objectFit = VALID_OBJECT_FITS[ds.objectFit] ? ds.objectFit : "cover";
    var posX = VALID_POSITION_X[ds.objectPositionX] ? ds.objectPositionX : "center";
    var posY = VALID_POSITION_Y[ds.objectPositionY] ? ds.objectPositionY : "center";
    var scale =
      typeof ds.scale === "number" && isFinite(ds.scale) && ds.scale >= IMAGE_SCALE_MIN && ds.scale <= IMAGE_SCALE_MAX
        ? ds.scale
        : 1;
    var src = IMAGE_BASE_PATH + file; // 固定の相対ベースパス+検証済みファイル名のみ(外部URL不可)
    var imgStyle = "object-fit:" + objectFit + ";object-position:" + posX + " " + posY + ";transform:scale(" + scale + ")";
    // "original"比率はCSSのaspect-ratioを強制せず、画像自体の縦横比を歪めない(container側は
    // max-heightのみで制約する、ai-concierge.css参照)。
    var wrapStyle = aspectRatio !== "original" ? ' style="aspect-ratio:' + VALID_ASPECT_RATIOS[aspectRatio] + '"' : "";
    return (
      '<div class="gbc-image-card" data-image-aspect="' +
      escapeHtml(aspectRatio) +
      '"' +
      wrapStyle +
      ">" +
      '<img class="gbc-image-card-img" data-image-id="' +
      escapeHtml(imageIdForMetrics) +
      '" src="' +
      escapeHtml(src) +
      '" alt="' +
      escapeHtml(alt) +
      '" loading="lazy" style="' +
      escapeHtml(imgStyle) +
      '" />' +
      "</div>"
    );
  }

  // STEP04-D ■3■4■5: 選択型接客UI用の固定Q&A公開マニフェスト(fixed-qa-manifest.js、
  // ai-concierge.jsより先に読み込まれる静的スクリプトがwindow.GBC_FIXED_QA_MANIFESTへ代入する)。
  // 回答本文・正式知識データ参照先・内部管理情報は含まれない(質問文・ID・カテゴリー・
  // 関連質問IDのみ、ai-business-platformのscripts/generate-fixed-qa-public-manifest.tsで
  // 単一の管理元から機械的に生成したもの)。未読込・空配列の場合は常に空の結果を返し、
  // 既存の文例挿入(fillAndFocus)へ安全側でフォールバックする(後述のgetManifestFor参照)。
  var FIXED_QA_MANIFEST = window.GBC_FIXED_QA_MANIFEST || [];
  var FIXED_QA_MANIFEST_BY_ID = {};
  FIXED_QA_MANIFEST.forEach(function (e) {
    FIXED_QA_MANIFEST_BY_ID[e.id] = e;
  });

  // 既存カテゴリー構造(STRINGS.categoriesのkey)から、公開マニフェストの対応するバケットを
  // 引くための対応表。既存のmanagementCategory/uiCategory/taxonomyId(いずれも既存の分類、
  // 本ラウンドで新たに発明した区分ではない)のみを使う。
  //   - coffee/coffee_experience/store_info: uiCategoryが1:1で対応する単独バケット
  //   - exp_*(8利用目的): managementCategoryが1:1で対応する
  //   - dietary_gluten/vegan/allergy: uiCategory="Dietary Options"内をtaxonomyId(06/07/08、
  //     既存のcategories.ts taxonomy)で細分化する
  //   - menu_drinks/menu_food_sets/menu_bakery: uiCategory="メニュー"は20件の単独バケットで、
  //     この3つの既存UI項目へ再編する区分がデータ側に存在しないため対象外とする(既存の
  //     文例挿入挙動のまま維持。カテゴリーを独自に再編しないため)。
  var FIXED_QA_FILTERS = {
    coffee: function (m) { return m.uiCategory === "コーヒー"; },
    store_info: function (m) { return m.uiCategory === "Store Info"; },
    coffee_experience: function (m) { return m.uiCategory === "Coffee Experiences"; },
    dietary_gluten: function (m) { return m.taxonomyId === "06"; },
    dietary_vegan: function (m) { return m.taxonomyId === "07"; },
    dietary_allergy: function (m) { return m.taxonomyId === "08"; },
    exp_pet: function (m) { return m.managementCategory === "ペット同伴"; },
    exp_lunch: function (m) { return m.managementCategory === "ランチ"; },
    exp_anniversary: function (m) { return m.managementCategory === "記念日・誕生日"; },
    exp_joshikai: function (m) { return m.managementCategory === "女子会"; },
    exp_business: function (m) { return m.managementCategory === "商談・打ち合わせ"; },
    exp_pcwork: function (m) { return m.managementCategory === "PC作業"; },
    exp_reading: function (m) { return m.managementCategory === "読書"; },
    exp_travel: function (m) { return m.managementCategory === "旅行・観光"; },
  };
  // STEP04-D-1 ■3■4: menu_drinks/menu_food_sets/menu_bakeryは、uiCategory="メニュー"が20件の
  // 単独バケットでtaxonomyId/keywordsのいずれも機械的に分割できないため、FIXED_QA_FILTERSの
  // 述語方式ではなく、実際の登録済み質問内容を人手で確認した明示的なID列(優先度順)で対応付ける
  // (キーワードによる曖昧な自動分類は行わない)。各IDは既存の固定Q&Aカタログに実在するIDのみを
  // 参照し、質問文・回答本文はここにハードコードせず、常に公開マニフェストから解決する
  // (単一の管理元を維持、二重管理を避ける)。
  //
  // 対応付けの考え方(■4で要求された優先順位の反映):
  //   - menu_drinks: ハンドドリップコーヒー(C02-02)を最優先。価格帯・種類・アイスコーヒー等が続く。
  //   - menu_food_sets: フードメニュー全体(C02-09)を起点に、スペシャルセット(C02-13、正式名称
  //     「グリーンビーンズコーヒーセット」)・プレミアムセット(C02-14)を優先候補とする。
  //   - menu_bakery: 自家製商品を含むベーカリー・デザート全体(C02-11)を最優先。
  //
  // C02-17(アイスクリームセットとは何ですか？)は「セット」でもあり「デザート」でもあるため、
  // 指示で明示的に許可された「同一IDを複数項目に対応付けてもよい」の運用としてfood_sets・bakery
  // 両方に含める(各リスト内では1回のみ、重複表示はない)。
  //
  // C02-20(どのようなメニューがありますか？、STEP04-D-3-3-Bで移行期間用の質問文から変更済み)・
  // C02-23(メニューは公式サイトで見られますか？)は
  // ドリンク/フード・セット/ベーカリーのいずれか一つに絞り込める内容ではなく、メニュー全体に
  // 横断的に関わる質問のため、独自判断で無理に1項目へ割り当てず、いずれのリストにも含めていない
  // (■3「対応付けが不明確な質問については独自判断で内容を変更せず報告する」に従い、
  // 詳細はCLAUDE.md/報告に記載する)。
  var FIXED_QA_EXPLICIT_IDS = {
    menu_drinks: ["C02-02", "C02-06", "C02-25", "C02-07", "C02-08", "C02-22", "C02-19"],
    menu_food_sets: ["C02-09", "C02-13", "C02-14", "C02-10", "C02-15", "C02-16", "C02-17", "C02-18", "C02-21"],
    menu_bakery: ["C02-11", "C02-12", "C02-17"],
    // STEP04-D-3 ■13: ドリンク/フード・セット/ベーカリーのいずれか一つに絞り込めない
    // メニュー横断質問。新しい分類基準を発明せず、既存の2件(C02-20/C02-23)のみを
    // 「メニュー」カード内の共通質問として提示する。
    menu_common: ["C02-20", "C02-23"],
  };
  var QUESTION_LIST_INITIAL_COUNT = 5; // ■5: 初期表示は原則3〜5件程度。

  // 明示的なID列(menu系3項目)を優先し、無ければ既存の述語方式(FIXED_QA_FILTERS)にフォールバックする。
  // いずれにも該当しない場合は空配列(呼び出し元のshowQuestionListが既存のfillAndFocusへ
  // 安全側でフォールバックする)。
  function getManifestFor(key) {
    var explicitIds = FIXED_QA_EXPLICIT_IDS[key];
    if (explicitIds) {
      return explicitIds
        .map(function (id) { return FIXED_QA_MANIFEST_BY_ID[id]; })
        .filter(function (e) { return !!e; });
    }
    var filter = FIXED_QA_FILTERS[key];
    if (!filter || FIXED_QA_MANIFEST.length === 0) return [];
    return FIXED_QA_MANIFEST.filter(filter);
  }

  // カテゴリー/サブ項目のkeyが、選択型接客(質問一覧表示)の対象かどうかを判定する
  // (述語方式・明示的ID方式のいずれかに対応表があれば対象)。
  function hasFixedQaMapping(key) {
    return !!FIXED_QA_FILTERS[key] || !!FIXED_QA_EXPLICIT_IDS[key];
  }

  // STEP04-A■6/■7: 名称を「AI Concierge」に統一(「チャット」「チャットボット」は使用しない)。
  // STEP04-A■8/■9: chips(フラットな7択)を、6分類のカード+目的別サブ項目のcategories構造へ再設計。
  // いずれもクリック時に入力欄へ文例を入れるだけの既存の挙動を再利用し、taxonomy・ルーティングには
  // 一切触れない(質問カテゴリーの実際の判定は従来どおりサーバー側の生成AIが行う)。
  var STRINGS = {
    ja: {
      launcherTitle: "AI Concierge",
      launcherSub: "ご質問・ご相談・ご予約",
      headerEyebrow: "GREEN BEANS COFFEE",
      headerTitle: "AI Concierge",
      headerSub: "上質なひとときへのご案内",
      placeholder: "ご質問を入力してください",
      send: "送信",
      sending: "送信中…",
      verifyFirst: "認証後に送信できます",
      turnstileHint: "送信前に認証をお願いします",
      privacyLink: "プライバシーポリシー",
      error: "通信エラーが発生しました。しばらくしてから再度お試しください。",
      errorRateLimit: "ただいまご利用が集中しているため、ご利用の上限に達しました。しばらく時間をおいてから、再度お試しください。",
      errorAuth: "認証の有効期限が切れた可能性があります。ページを再読み込みしてから、もう一度お試しください。",
      welcome: "上質なひとときを。\n\nコーヒーやお食事、店内での過ごし方など、お気軽にご相談ください。",
      related: "関連記事",
      relatedFallbackTitle: "関連記事",
      topicsLabel: "ご相談内容を選ぶ",
      backLabel: "戻る",
      showMoreLabel: "もっと見る",
      nextQuestionsLabel: "こちらもよくご質問いただきます",
      cta_tel: "お電話で予約",
      cta_tabelog: "食べログで予約",
      cta_instagram: "Instagramで予約",
      link_maps: "Google Mapsで見る",
      link_menu: "メニューを見る",
      link_instagram: "公式Instagramを見る",
      reserveLabel: "ご予約",
      reserveFill: "予約方法について教えてください",
      feedbackPrompt: "ご案内はお役に立ちましたか？",
      feedbackHelpful: "参考になった",
      feedbackNotResolved: "解決しなかった",
      feedbackThanks: "ご協力ありがとうございます。",
      micTitle: "音声入力（ブラウザの音声認識機能を使用します）",
      micListening: "お話しください…",
      // STEP04-H-4-B ■5: 音声入力開始前に一度だけ表示する、外部サービス利用に関する短縮案内
      // (ユーザー承認済み文言)。C14-09の正式なプライバシー案内はそのまま維持し、本文言は
      // 音声入力という操作に限定した、より目立つ場所での追加の注意喚起として機能する。
      micPrivacyNotice: "音声入力では、外部サービスを通じて入力内容が処理される場合がございます。個人情報や機密情報の入力はお控えください。",
      micTapAgainToStart: "もう一度マイクボタンを押すと、音声入力を開始します。",
      voiceLangBadgeTitleJa: "音声入力の言語：日本語（タップで切替）",
      voiceLangBadgeTitleEn: "音声入力の言語：英語（タップで切替）",
      micPermissionDenied: "マイクの使用が許可されませんでした。文字入力をご利用ください。",
      micNotSupported: "このブラウザは音声入力に対応していません。",
      micNoSpeech: "音声を認識できませんでした。もう一度お試しいただくか、文字入力をご利用ください。",
      micError: "音声入力でエラーが発生しました。文字入力をご利用ください。",
      categories: [
        { icon: "coffee", key: "coffee", label: "コーヒー", fill: "コーヒーやハンドドリップについて教えてください" },
        {
          icon: "menu",
          label: "メニュー",
          sub: [
            { key: "menu_drinks", label: "ドリンク", fill: "ドリンクメニューについて教えてください" },
            { key: "menu_food_sets", label: "フード・セット", fill: "フードメニューやセットメニューについて教えてください" },
            { key: "menu_bakery", label: "ベーカリー・デザート", fill: "ベーカリー・デザートについて教えてください" },
            // STEP04-D-3 ■13: ドリンク/フード・セット/ベーカリーのいずれにも絞り込めない
            // メニュー横断質問(C02-20/C02-23)を、既存の3項目を再編せず「メニュー」カード内の
            // 共通質問として追加する(既存6メインカテゴリー・8利用目的・17選択項目は維持)。
            { key: "menu_common", label: "その他のご質問", fill: "どのようなメニューがありますか？" },
          ],
        },
        {
          icon: "lounge",
          label: "目的別のご利用",
          sub: [
            { key: "exp_pet", label: "ペット同伴", fill: "ペット同伴での利用について教えてください" },
            { key: "exp_lunch", label: "ランチ", fill: "ランチでの利用について教えてください" },
            { key: "exp_anniversary", label: "記念日・誕生日", fill: "記念日や誕生日のお祝いについて教えてください" },
            { key: "exp_joshikai", label: "女子会", fill: "女子会での利用について教えてください" },
            { key: "exp_business", label: "商談", fill: "商談での利用について教えてください" },
            { key: "exp_pcwork", label: "PC作業", fill: "PC作業での利用について教えてください" },
            { key: "exp_reading", label: "読書", fill: "読書での利用について教えてください" },
            { key: "exp_travel", label: "旅行・観光", fill: "旅行や観光での利用について教えてください" },
          ],
        },
        {
          icon: "leaf",
          label: "お食事への配慮",
          sub: [
            { key: "dietary_gluten", label: "グルテンフリー", fill: "グルテンフリー対応について教えてください" },
            { key: "dietary_vegan", label: "ヴィーガン", fill: "ヴィーガン対応について教えてください" },
            { key: "dietary_allergy", label: "食物アレルギー", fill: "食物アレルギーについて相談したいです" },
          ],
        },
        { icon: "dripper", key: "coffee_experience", label: "コーヒー体験", fill: "焙煎体験やハンドドリップ体験について教えてください" },
        { icon: "pin", key: "store_info", label: "店舗・アクセス", fill: "営業時間やアクセスについて教えてください" },
      ],
    },
    en: {
      launcherTitle: "AI Concierge",
      launcherSub: "Questions & Reservations",
      headerEyebrow: "GREEN BEANS COFFEE",
      headerTitle: "AI Concierge",
      headerSub: "Your guide to a refined experience",
      // STEP8-8: スマートフォン幅(375/390/430px)で"Type your question"が入力欄内で途中で
      // 切れていたため、短い"Ask us…"へ変更。アクセシビリティ(placeholder自体は補助的な
      // ヒントでありラベル代わりにしない既存設計)・入力欄/送信ボタンのレイアウトは無変更。
      placeholder: "Ask us…",
      send: "Send",
      sending: "Sending…",
      verifyFirst: "Please verify to send",
      turnstileHint: "Please verify before sending",
      privacyLink: "Privacy Policy",
      error: "A connection error occurred. Please try again shortly.",
      errorRateLimit: "You've reached the usage limit for now. Please wait a little while and try again.",
      errorAuth: "Your verification may have expired. Please reload the page and try again.",
      welcome: "Make yourself at home.\n\nExplore our coffee, discover our menu, or find the perfect way to enjoy your time with us.",
      related: "Related articles",
      relatedFallbackTitle: "Related article",
      topicsLabel: "Explore Topics",
      backLabel: "Back",
      showMoreLabel: "Show more",
      nextQuestionsLabel: "You might also want to ask",
      cta_tel: "Call to reserve",
      cta_tabelog: "Reserve on Tabelog",
      cta_instagram: "Reserve via Instagram",
      link_maps: "View on Google Maps",
      link_menu: "View Menu",
      link_instagram: "View official Instagram",
      reserveLabel: "Reservations",
      reserveFill: "How can I make a reservation?",
      feedbackPrompt: "Was this information helpful?",
      feedbackHelpful: "Helpful",
      feedbackNotResolved: "Not resolved",
      feedbackThanks: "Thank you for your feedback.",
      micTitle: "Voice input (uses your browser's speech recognition)",
      micListening: "Listening…",
      micPrivacyNotice: "When using voice input, your input may be processed by external service providers. Please refrain from sharing personal or confidential information.",
      micTapAgainToStart: "Tap the microphone button again to start voice input.",
      voiceLangBadgeTitleJa: "Voice input language: Japanese (tap to switch)",
      voiceLangBadgeTitleEn: "Voice input language: English (tap to switch)",
      micPermissionDenied: "Microphone access was not granted. Please use text input instead.",
      micNotSupported: "Voice input isn't supported in this browser.",
      micNoSpeech: "We couldn't hear you. Please try again, or use text input instead.",
      micError: "A voice input error occurred. Please use text input instead.",
      categories: [
        { icon: "coffee", key: "coffee", label: "Coffee", fill: "Tell me about your coffee and hand-drip brewing." },
        {
          icon: "menu",
          label: "Menu Selection",
          sub: [
            { key: "menu_drinks", label: "Drinks", fill: "Tell me about the drink menu." },
            { key: "menu_food_sets", label: "Food & Sets", fill: "Tell me about the food menu and set menus." },
            { key: "menu_bakery", label: "Bakery & Dessert", fill: "Tell me about the bakery and dessert selection." },
            { key: "menu_common", label: "Other Questions", fill: "What's on the menu?" },
          ],
        },
        {
          icon: "lounge",
          label: "Your Experience",
          sub: [
            { key: "exp_pet", label: "Pet-Friendly", fill: "Tell me about visiting with a pet." },
            { key: "exp_lunch", label: "Lunch", fill: "Tell me about visiting for lunch." },
            { key: "exp_anniversary", label: "Anniversary", fill: "Tell me about celebrating an anniversary or birthday." },
            { key: "exp_joshikai", label: "Gatherings with Friends", fill: "Tell me about visiting with a group of friends." },
            { key: "exp_business", label: "Business Meetings", fill: "Tell me about using the cafe for a business meeting." },
            { key: "exp_pcwork", label: "Laptop Work", fill: "Tell me about working on a laptop here." },
            { key: "exp_reading", label: "Reading", fill: "Tell me about visiting to read." },
            { key: "exp_travel", label: "Travel & Sightseeing", fill: "Tell me about visiting while sightseeing in Tokyo." },
          ],
        },
        {
          icon: "leaf",
          label: "Dietary Options",
          sub: [
            { key: "dietary_gluten", label: "Gluten-Free", fill: "Tell me about your gluten-free options." },
            { key: "dietary_vegan", label: "Vegan", fill: "Tell me about your vegan options." },
            { key: "dietary_allergy", label: "Food Allergies", fill: "I'd like to ask about a food allergy." },
          ],
        },
        { icon: "dripper", key: "coffee_experience", label: "Coffee Experiences", fill: "Tell me about the roasting and hand-drip workshops." },
        { icon: "pin", key: "store_info", label: "Store Information", fill: "Tell me about your hours and how to get here." },
      ],
    },
  };

  var state = {
    lang: "ja",
    open: false,
    sessionId: "web-" + cryptoRandomId(),
    turnstileToken: null,
    turnstileWidgetId: null,
    sending: false,
    expandedCat: null, // STEP04-A■8: 展開中のカテゴリーカードのindex(nullなら全て折りたたみ)。
    lastMockKey: null, // STEP04-A-2■2: モックモード専用。実送信内容には影響しない。
    questionListKey: null, // STEP04-D: 質問一覧表示中のカテゴリーkey(nullならカードグリッド表示)。
    questionListExpanded: false, // STEP04-D ■5: 質問一覧の「もっと見る」展開状態。
    pendingFixedQaId: null, // STEP04-D ■4: 質問一覧から選択した場合のみ設定する、送信するfixed_qa_idヒント。
    lastMockEntry: null, // STEP04-D: モックモード専用。質問一覧から送信した場合のmanifestエントリ参照。
    reserveButtonHidden: false, // STEP04-D-3 ■9: 常設予約ボタンの一時非表示状態。
    inputMethod: "text", // STEP04-G ■9: GA4のinput_methodパラメータ用("text"|"voice")。
    // STEP04-E-1 ■10: 音声入力言語(SpeechRecognition.lang)は回答言語(state.lang)と独立して
    // 管理する。既定では回答言語に自動追従する(voiceLangManualOverride=falseの間)が、
    // ユーザーがバッジをタップして明示的に切り替えた場合は、その後の回答言語切替に追従しない
    // (入力したい言語と読みたい回答の言語が異なるケースに対応するための独立管理)。
    voiceLang: "ja-JP",
    voiceLangManualOverride: false,
    listening: false,
    // STEP04-H-4-B ■5: start()呼び出し後、onstart/onerror/onendのいずれかが発火するまでの間、
    // 連打による多重start()呼び出しを防止するための短命フラグ(listeningはonstart発火後にしか
    // trueにならないため、許可ダイアログ待ち等の間はこのフラグだけが唯一のガードになる)。
    micBusy: false,
    // STEP04-H-4-B ■7: 音声入力の外部サービス利用に関する案内(showSystemNotice)を
    // セッション内で一度だけ表示するためのフラグ。初回タップでは案内のみを表示し、
    // 認識は開始しない(お客様が案内を読まないまま自動的に音声認識が始まることを防ぐ)。
    micPrivacyNoticeShown: false,
    // STEP04-H-4-B ■6: 同一文言のシステム通知(マイク許可エラー等)が短時間に連続表示されるのを
    // 防ぐための直近表示記録。
    lastSystemNoticeText: null,
    lastSystemNoticeAt: 0,
  };

  function cryptoRandomId() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    return Math.random().toString(36).slice(2) + Date.now();
  }

  function t(key) {
    return STRINGS[state.lang][key];
  }

  var root = document.getElementById("gbc-ai-concierge-root");
  if (!root) return;

  root.innerHTML =
    '<button type="button" class="gbc-launcher" id="gbc-launcher">' +
    '  <span class="gbc-launcher-icon" id="gbc-launcher-icon" aria-hidden="true"></span>' +
    '  <span class="gbc-launcher-text">' +
    '    <span class="gbc-launcher-title" id="gbc-launcher-title"></span>' +
    '    <span class="gbc-launcher-sub" id="gbc-launcher-sub"></span>' +
    "  </span>" +
    "</button>" +
    '<div class="gbc-panel gbc-hidden" id="gbc-panel">' +
    '  <div class="gbc-header">' +
    '    <div class="gbc-header-top">' +
    "      <div>" +
    '        <div class="gbc-header-eyebrow" id="gbc-header-eyebrow"></div>' +
    '        <p class="gbc-header-title" id="gbc-header-title"></p>' +
    '        <div class="gbc-header-sub" id="gbc-header-sub"></div>' +
    "      </div>" +
    '      <div class="gbc-header-controls">' +
    '        <div class="gbc-lang-toggle">' +
    '          <button type="button" class="gbc-lang-btn" data-lang="ja" id="gbc-lang-ja">JA</button>' +
    '          <button type="button" class="gbc-lang-btn" data-lang="en" id="gbc-lang-en">EN</button>' +
    "        </div>" +
    '        <button type="button" class="gbc-close-btn" id="gbc-close">&times;</button>' +
    "      </div>" +
    "    </div>" +
    "  </div>" +
    // STEP04-A-3■3/■4: ヘッダー直下に常時操作可能な開閉バーを独立配置する(flex-shrink:0)。
    // カテゴリー一覧(.gbc-cat-panel)のみが展開/折りたたみの対象で、バー自体は高さ制御の対象外。
    '  <div class="gbc-toggle-bar">' +
    '    <button type="button" class="gbc-toggle-main" id="gbc-toggle-main" aria-expanded="false">' +
    '      <span class="gbc-toggle-icon" aria-hidden="true"></span>' +
    '      <span class="gbc-toggle-label" id="gbc-toggle-label"></span>' +
    '      <span class="gbc-toggle-chevron" id="gbc-toggle-chevron" aria-hidden="true"></span>' +
    "    </button>" +
    // STEP04-A-3(予約ボタン最終配置): 開閉バー右端に独立した小さな予約ボタン。開閉操作とは無関係。
    '    <button type="button" class="gbc-reserve-compact" id="gbc-reserve-btn">' +
    '      <span class="gbc-reserve-compact-chip">' +
    '        <span class="gbc-reserve-compact-icon" aria-hidden="true"></span>' +
    '        <span id="gbc-reserve-label"></span>' +
    "      </span>" +
    "    </button>" +
    "  </div>" +
    // STEP04-A-3■2: .gbc-cat-panelが外側のクリップ境界(overflow:hidden)、内側の.gbc-cat-scrollが
    // 実スクロール領域(overflow-y:auto)。二重構造にすることで、JSの高さ計算が多少ずれても
    // メッセージ領域側へ視覚的に溢れ出すことがない(前面/背面のような重複表示を構造的に防止)。
    '  <div class="gbc-cat-panel gbc-collapsed" id="gbc-cat-panel">' +
    '    <div class="gbc-cat-scroll" id="gbc-cat-scroll">' +
    '      <div class="gbc-cat-grid" id="gbc-cat-grid"></div>' +
    "    </div>" +
    "  </div>" +
    '  <div class="gbc-messages" id="gbc-messages"></div>' +
    '  <div class="gbc-turnstile-wrap" id="gbc-turnstile-wrap">' +
    '    <div id="gbc-turnstile"></div>' +
    "  </div>" +
    '  <div class="gbc-input-row">' +
    // STEP04-E-1 ■10: マイクボタンは音声認識API非対応ブラウザではJS側で非表示にする(初期状態は
    // 非表示、対応確認後に表示する)。
    // STEP04-E-1-A ■5で修正: voice-lang-badgeは以前mic-btn内部に絶対配置の小さなバッジとして
    // 重ねていたため、実際のタップ領域が44×44px未満(約32×28px)だった。送信ボタン等との重複を
    // 避けつつ44×44pxを確保するため、mic-btnの入れ子から外し、入力行の独立したフレックス要素
    // (兄弟ボタン)として再配置する。これによりCSSのflexレイアウトが要素間の重複を構造的に防ぐ
    // (絶対配置のオフセット計算に頼らない)。ネイティブ<button>のため、キーボード操作・
    // focus-visible表示も既存の汎用button選択子でそのまま対応する(追加のARIA属性は不要)。
    '    <button type="button" class="gbc-mic-btn gbc-hidden" id="gbc-mic-btn">' +
    '      <span class="gbc-mic-icon" id="gbc-mic-icon"></span>' +
    "    </button>" +
    '    <button type="button" class="gbc-voice-lang-badge gbc-hidden" id="gbc-voice-lang-badge"></button>' +
    '    <input type="text" class="gbc-input" id="gbc-input" />' +
    '    <button type="button" class="gbc-send-btn" id="gbc-send" disabled></button>' +
    "  </div>" +
    // STEP9-B: パネル下部に日英のプライバシーポリシーリンク(言語に応じてhref/ラベルを切替、別タブ表示)。
    '  <div class="gbc-panel-foot"><a id="gbc-privacy-link" href="/privacy-policy/" target="_blank" rel="noopener noreferrer"></a></div>' +
    "</div>";

  var el = {
    launcher: document.getElementById("gbc-launcher"),
    launcherIcon: document.getElementById("gbc-launcher-icon"),
    launcherTitle: document.getElementById("gbc-launcher-title"),
    launcherSub: document.getElementById("gbc-launcher-sub"),
    panel: document.getElementById("gbc-panel"),
    headerEyebrow: document.getElementById("gbc-header-eyebrow"),
    headerTitle: document.getElementById("gbc-header-title"),
    headerSub: document.getElementById("gbc-header-sub"),
    langJa: document.getElementById("gbc-lang-ja"),
    langEn: document.getElementById("gbc-lang-en"),
    close: document.getElementById("gbc-close"),
    toggleMain: document.getElementById("gbc-toggle-main"),
    toggleIcon: document.querySelector("#gbc-toggle-main .gbc-toggle-icon"),
    toggleLabel: document.getElementById("gbc-toggle-label"),
    toggleChevron: document.getElementById("gbc-toggle-chevron"),
    catPanel: document.getElementById("gbc-cat-panel"),
    catScroll: document.getElementById("gbc-cat-scroll"),
    reserveBtn: document.getElementById("gbc-reserve-btn"),
    reserveIcon: document.querySelector("#gbc-reserve-btn .gbc-reserve-compact-icon"),
    reserveLabel: document.getElementById("gbc-reserve-label"),
    catGrid: document.getElementById("gbc-cat-grid"),
    messages: document.getElementById("gbc-messages"),
    turnstileWrap: document.getElementById("gbc-turnstile-wrap"),
    turnstileContainer: document.getElementById("gbc-turnstile"),
    input: document.getElementById("gbc-input"),
    send: document.getElementById("gbc-send"),
    privacyLink: document.getElementById("gbc-privacy-link"),
    micBtn: document.getElementById("gbc-mic-btn"),
    micIcon: document.getElementById("gbc-mic-icon"),
    voiceLangBadge: document.getElementById("gbc-voice-lang-badge"),
  };
  // STEP04-H-4補足(ロゴ変更): コーヒーカップのラインアイコン(ICONS.coffee)から、正式に
  // 採用された赤いハート型ロゴ(coffee-bean-heart、B案)へ変更。ロゴの再生成・デザイン変更は
  // 行わず、承認済み画像をそのまま<img>で表示する(言語に依存しないため初期化時に一度だけ設定)。
  // width/height属性を明示し、画像読み込み前後のレイアウトずれ(CLS)を防止する。
  // STEP05緊急修正(2026-12-07): ロゴはこのスクリプト(ai-concierge.js)と同じ階層に配置されている。
  // 従来はページ相対パス指定だったため、全公開ページ(各階層)では/ai-concierge/配下のロゴに解決できず
  // 404になっていた。スクリプト自身のURLから基準パスを導出し、全公開ページ(/ai-concierge/)・検証ページ
  // (/ai-concierge-test/)・ローカルプレビュー(ルート配信)のいずれでも正しく解決させる(表示のみの修正)。
  function conciergeAssetBase() {
    var s = document.querySelector('script[src$="/ai-concierge.js"]') ||
            document.querySelector('script[src$="ai-concierge.js"]');
    if (s && s.getAttribute("src")) return s.getAttribute("src").replace(/[^/]*$/, "");
    return "/ai-concierge/";
  }
  el.launcherIcon.innerHTML =
    '<img src="' + conciergeAssetBase() + 'launcher-logo-heart.webp" width="28" height="28" alt="" />';

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function renderStaticText() {
    el.launcherTitle.textContent = t("launcherTitle");
    el.launcherSub.textContent = t("launcherSub");
    el.headerEyebrow.textContent = t("headerEyebrow");
    el.headerTitle.textContent = t("headerTitle");
    // STEP04-A■4: 英語表示時のみ上品なラテン文字セリフ体に切り替える(外部フォント通信なし)。
    el.headerTitle.classList.toggle("gbc-font-en", state.lang === "en");
    el.headerSub.textContent = t("headerSub");
    el.input.placeholder = t("placeholder");
    el.send.textContent = t("send");
    if (el.privacyLink) {
      el.privacyLink.textContent = t("privacyLink");
      el.privacyLink.setAttribute("href", state.lang === "ja" ? "/privacy-policy/" : "/en/privacy-policy/");
    }
    el.langJa.classList.toggle("gbc-active", state.lang === "ja");
    el.langEn.classList.toggle("gbc-active", state.lang === "en");

    // STEP04-E-1 ■10: マイクボタン・音声入力言語バッジの表示文言を更新する。マイクボタン自体の
    // 表示/非表示(ブラウザ対応状況)はinitVoiceInput()が一度だけ判定し、ここでは変更しない。
    el.micIcon.innerHTML = ICONS.mic;
    el.micBtn.title = t("micTitle");
    var voiceIsJa = state.voiceLang === "ja-JP";
    el.voiceLangBadge.textContent = voiceIsJa ? "JA" : "EN";
    el.voiceLangBadge.title = voiceIsJa ? t("voiceLangBadgeTitleJa") : t("voiceLangBadgeTitleEn");

    // STEP04-A-3(予約ボタン最終配置): 開閉バー右端の独立した小さな予約ボタン
    // (入力欄への文例挿入のみ、予約を確定するものではない。開閉操作とは無関係)。
    el.reserveIcon.innerHTML = ICONS.calendar_check;
    el.reserveLabel.textContent = t("reserveLabel");

    // STEP04-A-3■3: 開閉バーは常時表示・常時同じ文言("ご相談内容を選ぶ"/"Explore Topics")。
    // 開閉状態はシェブロンの向き(.gbc-open)とaria-expandedのみで表現する。
    el.toggleIcon.innerHTML = ICONS.topics;
    el.toggleChevron.innerHTML = ICONS.chevron;
    el.toggleLabel.textContent = t("topicsLabel");

    // STEP04-D-3 ■9: 現在のstate.reserveButtonHiddenを再反映するだけで、ここではstate自体を
    // 変更しない(日英切替・パネル再描画のたびに非表示状態が意図せず解除されることはない)。
    applyReserveButtonVisibility();

    renderCategories();
  }

  // STEP04-D-3 ■9: 緊急時固定回答・アレルギー固定回答・生成AI出力防御による差し替えの
  // いずれかの場合(json.safety_response、既存の信頼できるサーバー側判定結果)のみ、常設予約
  // ボタンを一時的に非表示にする。answer本文の文字列内容には一切依存しない。日英切替・
  // 閉じる/再表示だけでは復帰させず、次に通常の接客状態(safety_response:false)の回答を
  // 受け取った時点で明確に再表示する。
  function applyReserveButtonVisibility() {
    el.reserveBtn.classList.toggle("gbc-hidden-safety", state.reserveButtonHidden);
  }

  // STEP04-A■8/■9: 6分類のカードを描画する。サブ項目を持つカードはタップで展開/折りたたみ、
  // 単一トピックのカードはタップで直接入力欄へ文例を入れる(既存のfocus→折りたたみ挙動を再利用)。
  // taxonomy ID・質問ルーティングは一切変更しない(文例を入力欄に入れるのみ、送信は従来通りユーザー操作)。
  // STEP04-A-2■2: mockKeyは表示確認用モック応答を質問内容と一致させるためだけの補助情報であり、
  // 実APIへのリクエスト内容(message本文)には一切影響しない。
  function fillAndFocus(text, mockKey) {
    el.input.value = text;
    state.lastMockKey = mockKey || null;
    el.input.focus();
    updateSendEnabled();
  }

  // STEP04-D ■4■5: カテゴリー/利用目的をタップした際、公開マニフェストに対応するバケットが
  // あれば実際の固定Q&A質問一覧を表示する(選択型接客)。対応するバケットが無い場合
  // (menu_drinks/menu_food_sets/menu_bakery、またはマニフェスト未読込時)は、既存の
  // 文例挿入(fillAndFocus)へ安全側でフォールバックする(クラッシュ・空白表示を防ぐ)。
  function showQuestionList(key, fallbackFill, fallbackMockKey) {
    var list = getManifestFor(key);
    if (list.length === 0) {
      fillAndFocus(fallbackFill, fallbackMockKey);
      return;
    }
    state.questionListKey = key;
    state.questionListExpanded = false;
    // ■7「前の画面へ戻る」/「メインカテゴリーへ戻る」の両方を区別して満たすため、
    // state.expandedCatは変更しない(「ペット同伴」等のサブチップをタップして質問一覧に入った
    // 場合、戻るボタンで「ペット同伴」等が展開された状態のサブチップ画面=前の画面へ戻る。
    // そこから既存の「目的別のご利用」カードを再タップすれば折りたたまれ、6分類のメイン
    // カテゴリー画面に戻る=既存のトグル挙動がそのまま「メインカテゴリーへ戻る」を兼ねる)。
    renderCategories();
  }

  // STEP04-D ■4: 選択型接客の質問一覧(戻るボタン＋質問チップ＋「もっと見る」)。
  // ■5: 初期表示は3〜5件を目安とし、候補が多い場合は追加表示(もっと見る)で対応する
  // (スマートフォン画面を圧迫しないよう、.gbc-cat-scrollの既存スクロール領域内に収める)。
  function renderQuestionList(key) {
    el.catGrid.innerHTML = "";
    var list = getManifestFor(key);
    var expanded = state.questionListExpanded;
    var visible = expanded ? list : list.slice(0, QUESTION_LIST_INITIAL_COUNT);

    var backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "gbc-qlist-back";
    backBtn.textContent = "← " + t("backLabel");
    backBtn.addEventListener("click", function () {
      state.questionListKey = null;
      state.questionListExpanded = false;
      renderCategories();
    });
    el.catGrid.appendChild(backBtn);

    var listWrap = document.createElement("div");
    listWrap.className = "gbc-qlist";
    visible.forEach(function (entry) {
      var item = document.createElement("button");
      item.type = "button";
      item.className = "gbc-qlist-item";
      item.textContent = state.lang === "ja" ? entry.questionJa : entry.questionEn;
      item.addEventListener("click", function () {
        sendFixedQaQuestion(entry);
      });
      listWrap.appendChild(item);
    });
    el.catGrid.appendChild(listWrap);

    if (!expanded && list.length > QUESTION_LIST_INITIAL_COUNT) {
      var moreBtn = document.createElement("button");
      moreBtn.type = "button";
      moreBtn.className = "gbc-qlist-more";
      moreBtn.textContent = t("showMoreLabel");
      moreBtn.addEventListener("click", function () {
        state.questionListExpanded = true;
        renderQuestionList(key);
      });
      el.catGrid.appendChild(moreBtn);
    }
  }

  // STEP04-D ■4: 質問一覧から選んだ質問を、既存のsendMessage()パイプライン(Turnstile→レート
  // 制限→安全性判定→固定Q&A/生成AI)に通して送信する。安全性判定・既存の厳密一致方式を
  // 迂回する経路は新設していない。Turnstile認証が未完了の場合は、既存のSend無効化と同じ基準で
  // 自動送信を行わず、入力欄へ反映するのみに留める(ユーザー自身の送信操作を待つ)。
  function sendFixedQaQuestion(entry) {
    var text = state.lang === "ja" ? entry.questionJa : entry.questionEn;
    state.pendingFixedQaId = entry.id;
    state.lastMockEntry = entry;
    // STEP04-D-1 ■6で発見・修正(その1): 以前はlastMockKeyを変更していなかったため、以前に
    // fillAndFocus経由で設定された古いlastMockKeyが残っていると、モックモードでの回答表示が
    // 無関係な古いカテゴリーの固定文になってしまう不整合があった。質問一覧からの送信では
    // 原則lastMockKeyをnullにし、モック回答は中立的な表示確認用メッセージになる
    // (実送信内容・実APIの挙動には影響しない、表示のみの修正)。
    // STEP04-D-1 ■6で発見・修正(その2): ただしアレルギー(taxonomyId="08")に該当する質問は、
    // 既存の安全性優先モック(MOCK_ANSWERS.dietary_allergy、実際のallergyPolicy.tsの固定文言と
    // 一致させた既存コンテンツ)を再利用して正確に表示する(新規コンテンツの追加ではない)。
    state.lastMockKey = entry.taxonomyId === "08" ? "dietary_allergy" : null;
    state.questionListKey = null;
    state.questionListExpanded = false;
    el.input.value = text;
    updateSendEnabled();
    var turnstileOk = MOCK_MODE || !!state.turnstileToken;
    if (turnstileOk && !state.sending) {
      sendMessage();
    } else {
      renderCategories();
      el.input.focus();
    }
  }

  function renderCategories() {
    if (state.questionListKey) {
      renderQuestionList(state.questionListKey);
      return;
    }
    el.catGrid.innerHTML = "";
    var cats = t("categories");
    cats.forEach(function (cat, idx) {
      var card = document.createElement("button");
      card.type = "button";
      card.className = "gbc-cat-card" + (state.expandedCat === idx ? " gbc-active" : "");
      card.innerHTML =
        '<span class="gbc-cat-card-icon" aria-hidden="true">' + (ICONS[cat.icon] || "") + "</span>" +
        '<span class="gbc-cat-card-label">' + escapeHtml(cat.label) + "</span>";
      card.addEventListener("click", function () {
        if (cat.sub) {
          state.expandedCat = state.expandedCat === idx ? null : idx;
          renderCategories();
        } else if (hasFixedQaMapping(cat.key)) {
          showQuestionList(cat.key, cat.fill, cat.key);
        } else {
          fillAndFocus(cat.fill, cat.key);
        }
      });
      el.catGrid.appendChild(card);

      if (cat.sub && state.expandedCat === idx) {
        var subWrap = document.createElement("div");
        subWrap.className = "gbc-cat-sub";
        cat.sub.forEach(function (s) {
          var chip = document.createElement("button");
          chip.type = "button";
          chip.className = "gbc-chip";
          chip.textContent = s.label;
          chip.addEventListener("click", function () {
            if (hasFixedQaMapping(s.key)) {
              showQuestionList(s.key, s.fill, s.key);
            } else {
              fillAndFocus(s.fill, s.key);
            }
          });
          subWrap.appendChild(chip);
        });
        el.catGrid.appendChild(subWrap);
      }
    });
  }

  // STEP04-A-5■1/■5で抜本的に再設計: これまでのJS実測値ベースのmax-height計算
  // (clampQuickAreaHeight)は、複数回の調整を経ても計算結果が意図した200〜260pxに
  // 届かず(観測値は約50px→約110px)、測定誤差が積み重なる構造そのものが不安定要因だった。
  // ユーザーの明示的な許可(「メッセージ領域を一時的に非表示にする方式も検討してください」)に基づき、
  // JSによるpx計算を全廃し、CSSのみで解決する方式に置き換える:
  //   - カテゴリー選択中は.gbc-messagesに.gbc-temporarily-hiddenを付与して非表示にする
  //     (display:noneのみ。DOM・会話履歴は一切変更しないため、再表示時にそのまま復元される
  //     ─ scrollTopもブラウザ標準の挙動でdisplay:none中も保持される)。
  //   - これにより.gbc-cat-panel(flex-shrink:1)はメッセージ領域と空間を奪い合う必要がなくなり、
  //     CSS側の.gbc-cat-scrollの固定max-height(min(280px,55vh)、6カード2列×3段が
  //     スクロールなしで収まるよう実測算出した値)がそのまま適用される。
  //   - 極端に短い画面でCSSのmax-height・他要素の合計がパネル全体を超える場合のみ、
  //     flex-shrink:1とoverflow-y:autoにより.gbc-cat-panel自身が縮み、内部スクロールで
  //     全選択肢へのアクセスを維持する(header/開閉バー/Turnstile/入力欄はflex-shrink:0のため
  //     画面外に押し出されない)。
  function expandCategoryPanel() {
    el.catPanel.classList.remove("gbc-collapsed");
    el.toggleMain.setAttribute("aria-expanded", "true");
    el.toggleMain.classList.add("gbc-open");
    el.messages.classList.add("gbc-temporarily-hidden");
    el.catScroll.scrollTop = 0; // 再展開時は一覧の先頭から表示する。
  }
  function collapseCategoryPanel() {
    el.catPanel.classList.add("gbc-collapsed");
    el.toggleMain.setAttribute("aria-expanded", "false");
    el.toggleMain.classList.remove("gbc-open");
    el.messages.classList.remove("gbc-temporarily-hidden");
  }
  el.toggleMain.addEventListener("click", function () {
    if (el.catPanel.classList.contains("gbc-collapsed")) {
      expandCategoryPanel();
    } else {
      collapseCategoryPanel();
    }
  });

  function addMessage(role, html, options) {
    var div = document.createElement("div");
    div.className = "gbc-msg gbc-msg-" + role;
    // STEP7補足(P1①): サーバーのjson.safety_response判定結果をDOM属性として保持する。
    // options.isSafetyResponseが明示的にfalseでない限り"1"(安全側=分析イベント抑制対象)
    // とする(fail-closed)。これにより、後発のクリック・読込・表示イベントがどの回答に
    // 属するかを、質問文・回答文の再解釈なしに既存のレスポンス構造だけで判定できる。
    div.setAttribute("data-safety-response", options && options.isSafetyResponse === false ? "0" : "1");
    div.innerHTML = html;
    el.messages.appendChild(div);
    // STEP03-A-2: AI回答受信後は、回答の「冒頭」が見える位置までスクロールする
    // (長い回答の場合、末尾までスクロールすると冒頭が隠れてしまうため)。
    // ユーザー自身の発言や通常のシステムメッセージは従来どおり最下部へスクロールする。
    if (options && options.scrollToTop) {
      div.scrollIntoView({ block: "start" });
    } else {
      el.messages.scrollTop = el.messages.scrollHeight;
    }
    return div;
  }

  function showWelcomeIfEmpty() {
    if (el.messages.children.length === 0) {
      addMessage("ai", escapeHtml(t("welcome")));
    }
  }

  function setLang(lang) {
    if (state.lang === lang) return;
    state.lang = lang;
    // STEP04-E-1 ■6/■10: 回答言語の切り替え自体はOpenAI APIを呼び出さず、会話履歴も消去しない
    // (renderStaticTextはヘッダー等の静的文言のみを更新し、既存の.gbc-messagesの中身には触れない)。
    // 音声入力言語は、ユーザーが明示的に上書きしていない限り回答言語に自動追従する。
    if (!state.voiceLangManualOverride) {
      state.voiceLang = lang === "ja" ? "ja-JP" : "en-US";
    }
    renderStaticText();
  }

  el.langJa.addEventListener("click", function () { setLang("ja"); });
  el.langEn.addEventListener("click", function () { setLang("en"); });

  // STEP04-A-3■3: 予約ボタンは開閉バー内で開閉ボタンとは独立した操作要素。
  // 文例を入力欄に入れるだけで、予約を確定するものではない(実際の予約CTA表示は
  // サーバーのjson.ctaに基づく既存制御=カテゴリーID11のまま、ここでは変更しない)。
  el.reserveBtn.addEventListener("click", function (e) {
    e.stopPropagation(); // 開閉バーの開閉操作を誤作動させない(構造上は兄弟要素だが保険として明示)。
    fillAndFocus(t("reserveFill"), "reserve");
  });

  function openPanel() {
    state.open = true;
    el.panel.classList.remove("gbc-hidden");
    el.launcher.classList.add("gbc-hidden");
    showWelcomeIfEmpty();
    ensureTurnstileLoaded();
    lockBodyScroll();
    applyViewportHeight();
    // STEP04-G ■9: 起動イベントはページ内で1回のみ送信する(二重送信防止、パネルの開閉自体は何度でも可能)。
    if (!ga4WidgetOpenSent) {
      ga4WidgetOpenSent = true;
      sendGa4Event("gbc_ai_widget_open", { lang: state.lang, traffic_medium: TRAFFIC_MEDIUM });
    }
  }
  function closePanel() {
    state.open = false;
    el.panel.classList.add("gbc-hidden");
    el.launcher.classList.remove("gbc-hidden");
    unlockBodyScroll();
    // STEP03-D-2■A: パネルを閉じた際、キーボード表示用に上書きしたインラインheightを解除する。
    // 次回オープン時はCSS側の既定値(dvh/vh)から再計算される(適切なイベント・スタイルの解除)。
    el.panel.style.height = "";
  }
  el.launcher.addEventListener("click", openPanel); // ユーザー操作によるオープンのみ。自動ポップアップはしない。
  el.close.addEventListener("click", closePanel);

  // STEP03-D-2■A: パネル表示中のみ背景ページのスクロールを止める。スクロール位置自体は
  // document.bodyのoverflowを変更するだけで(position:fixedへの切替をしない)動かさないため、
  // 既存ページの閲覧位置を失わない。
  var savedBodyOverflow = "";
  function lockBodyScroll() {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  function unlockBodyScroll() {
    document.body.style.overflow = savedBodyOverflow;
  }

  // STEP03-D-2■A: Visual Viewport APIで実際に表示可能な高さ(仮想キーボード表示中はそれだけ縮む)を
  // 取得し、パネルの高さをその場で追従させる。未対応ブラウザ(Visual Viewport非対応)ではwindow.visualViewport
  // 自体が存在せず何もしないため、CSS側のdvh/vh指定のみで動作する(退行なし)。
  function applyViewportHeight() {
    if (!state.open) return;
    var vv = window.visualViewport;
    if (!vv) return;
    var isMobile = window.innerWidth <= 480;
    var margin = isMobile ? 16 : 40;
    // 「実際に今見えている高さ」。仮想キーボード表示中はvv.heightがその分縮む。
    var available = Math.max(320, vv.height - margin);
    // STEP04-H-4-B で発見・修正: 従来はavailableを常にインラインheightとして適用していたため、
    // キーボード非表示時(PC・通常のモバイル表示時)でも、CSS側の設計上限
    // (デスクトップ`min(700px, 100vh-40px)`、モバイル`min(85dvh, 100dvh-16px)`)を無視して
    // パネルがビューポート高さいっぱいまで伸びていた。会話が短い場合、.gbc-messages(flex:1)が
    // この余分な高さを丸ごと吸収するため、入力欄の上(メッセージ領域内)に大きな空白ができる
    // 結果になっていた(PC「入力欄の下に不要な空白」・モバイル「パネル半分が空白」の根本原因)。
    // CSS設計上限をwindow.innerHeight基準で近似し、「キーボード等により実際の表示高さが
    // 設計上限を下回る場合」のみインラインで追従させる(縮める方向の上書きのみ残す)。
    // 設計上限以上に余裕がある場合はインラインheightを解除し、CSS自身のmin()指定に委ねる
    // (キーボード表示時の追従という既存の目的・挙動は完全に維持したまま、
    // 「キーボードが無いのに無条件で引き伸ばす」という誤った適用のみを取り除く)。
    var designCap = isMobile
      ? Math.min(window.innerHeight * 0.85, window.innerHeight - 16)
      : Math.min(700, window.innerHeight - 40);
    if (available < designCap) {
      el.panel.style.height = available + "px";
    } else {
      el.panel.style.height = "";
    }
    // キーボード表示/非表示で利用可能な高さが変わった際、最新のメッセージが見える位置を維持する。
    el.messages.scrollTop = el.messages.scrollHeight;
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", applyViewportHeight);
    window.visualViewport.addEventListener("scroll", applyViewportHeight);
  }

  // --- Turnstile ---
  var turnstileScriptLoading = false;
  function ensureTurnstileLoaded() {
    if (window.turnstile) {
      renderTurnstile();
      return;
    }
    if (turnstileScriptLoading) return;
    turnstileScriptLoading = true;
    var s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js";
    s.async = true;
    s.defer = true;
    s.onload = renderTurnstile;
    document.head.appendChild(s);
  }
  function renderTurnstile() {
    if (state.turnstileWidgetId !== null) return; // 既に描画済み
    state.turnstileWidgetId = window.turnstile.render("#gbc-turnstile", {
      sitekey: TURNSTILE_SITE_KEY,
      // STEP03-A-2: "compact"は幅が狭まる代わりに縦に長くなる(Cloudflare公式仕様)ため、
      // 420px幅のパネルでは逆に縦スペースを消費する。省スペース化は周囲のラッパー余白を
      // 詰めることで対応し、ウィジェット自体は公式のsize:"normal"のまま変更しない。
      size: "normal",
      // STEP03-D-2■D: 公式オプションのみで省スペース化する。theme:"light"でページ全体のトーンに
      // 合わせ、appearance:"interaction-only"でユーザー操作が必要な場合のみウィジェットを表示する
      // (非インタラクティブと判定された場合は何も表示されない)。セキュリティ機能(サーバー側検証・
      // トークン単回使用・毎回のreset())は変更しない。
      theme: "light",
      appearance: "interaction-only",
      callback: function (token) {
        state.turnstileToken = token;
        updateSendEnabled();
      },
      "expired-callback": function () {
        state.turnstileToken = null;
        updateSendEnabled();
      },
    });
  }
  function resetTurnstile() {
    state.turnstileToken = null;
    if (window.turnstile && state.turnstileWidgetId !== null) {
      window.turnstile.reset(state.turnstileWidgetId);
    }
    updateSendEnabled();
  }

  function updateSendEnabled() {
    var turnstileOk = MOCK_MODE || !!state.turnstileToken; // モックモードのみTurnstile要件を免除(表示確認専用)。
    el.send.disabled = state.sending || !turnstileOk || el.input.value.trim().length === 0;
  }
  el.input.addEventListener("input", updateSendEnabled);
  // STEP04-A-2■2: プログラムによるvalue設定は"input"イベントを発火させないため、
  // ここでのクリアは「ユーザー自身が文例を手で編集した場合」にのみ働く
  // (カテゴリー選択で入れた文例と中身が変わった可能性があるため、モック対応をリセットする)。
  el.input.addEventListener("input", function () {
    state.lastMockKey = null;
    // STEP04-D ■4: ユーザーが文例を手で編集した場合は、質問一覧由来のfixed_qa_idヒントを破棄する
    // (サーバー側は送信文と登録済み質問文の完全一致を要求するため、仮に破棄せず送っても安全側で
    // 無視されるだけだが、意図を明確にするためクライアント側でも破棄する)。
    state.pendingFixedQaId = null;
    state.lastMockEntry = null;
    // STEP04-G ■9: 手入力(ネイティブのinputイベント)が発火した場合はテキスト入力として記録する。
    // 音声認識結果の代入(onresult)はプログラムによるvalue設定のためこのイベントを発火させない
    // (既存のコメントのとおり)。ユーザーが音声認識結果を手で編集した場合は、ここで"text"に戻る
    // (実際の入力方法の実態と一致させる)。
    state.inputMethod = "text";
  });
  el.input.addEventListener("focus", collapseCategoryPanel); // STEP03-D-2■A: 入力時はカテゴリー欄を省スペース化する。
  el.input.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !el.send.disabled) sendMessage();
  });
  el.send.addEventListener("click", sendMessage);

  // STEP04-E-1 ■10/■11/■12: 音声入力(ブラウザのWeb Speech API、SpeechRecognition)。
  // 有料の外部音声認識APIは導入しない。音声データ自体はこのJSからどこにも送信・保存しない
  // (ブラウザの実装がどのように音声を処理するかはブラウザ依存であり、本コードが制御・関与する
  // 範囲外)。認識結果の文章を入力欄に表示するのみで、自動送信は行わない(■11)。
  var SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
  var recognition = null;

  function stopListeningUi() {
    state.listening = false;
    state.micBusy = false;
    el.micBtn.classList.remove("gbc-listening");
    el.input.placeholder = t("placeholder");
  }

  function showSystemNotice(text) {
    // STEP04-H-4-B ■6: 同一文言の通知が短時間(3秒)に連続表示されるのを防ぐ。連打や、
    // ブラウザによってstart()失敗時にonerror/catch双方が反応するケース等で、同じ文面が
    // 立て続けに会話履歴へ積み重なることを避ける(通知の抑止であり、マイク機能自体の
    // 再試行・復帰を妨げるものではない)。
    var now = Date.now();
    if (state.lastSystemNoticeText === text && now - state.lastSystemNoticeAt < 3000) return;
    state.lastSystemNoticeText = text;
    state.lastSystemNoticeAt = now;
    // 既存のaddMessage("system", ...)相当の軽量な通知。会話履歴を汚さないよう、
    // マイク関連の案内はこの専用のシステムメッセージ形式で表示する(既存のgbc-msg-system再利用)。
    addMessage("system", escapeHtml(text));
  }

  if (SpeechRecognitionCtor) {
    el.micBtn.classList.remove("gbc-hidden");
    // STEP04-E-1-A ■5: 言語切替ボタンも、音声入力自体が使えないブラウザでは意味を持たないため、
    // マイクボタンと同じ条件で表示する(非対応ブラウザでは両方とも非表示のまま)。
    el.voiceLangBadge.classList.remove("gbc-hidden");
    recognition = new SpeechRecognitionCtor();
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onstart = function () {
      state.micBusy = false;
      state.listening = true;
      el.micBtn.classList.add("gbc-listening");
      el.input.placeholder = t("micListening");
    };

    recognition.onresult = function (event) {
      // ■11: 認識結果は入力欄に反映するのみ。お客様が確認・修正し、送信ボタンを押すまで送信しない。
      var transcript = event.results && event.results[0] && event.results[0][0] ? event.results[0][0].transcript : "";
      if (transcript) {
        el.input.value = transcript;
        // プログラムによるvalue設定は"input"イベントを発火しないため、既存のinputリスナー
        // (updateSendEnabled・モック状態のリセット)を手動で呼び、通常の文字入力と同じ状態にする。
        updateSendEnabled();
        state.lastMockKey = null;
        state.pendingFixedQaId = null;
        state.lastMockEntry = null;
        state.inputMethod = "voice"; // STEP04-G ■9: GA4のinput_methodパラメータ用。
        el.input.focus();
      }
    };

    recognition.onerror = function (event) {
      // STEP04-H-4-B ■6: onerror到達時点でmicBusyを解除する(許可待ち中の連打ガードを
      // いつまでも残さない)。state.listeningは元々onstart以降でのみtrueになるため、
      // 許可待ち・エラー発生時点ではfalseのままだが、micBusyはここで明示的に戻す。
      state.micBusy = false;
      // ■11: 停止・キャンセル・許可拒否・無音・認識エラーのいずれでも、文字入力へ安全に
      // 切り替えられる状態に戻す(録音を自動再開したり、ユーザー操作なしに何かを送信しない)。
      if (event.error === "not-allowed" || event.error === "permission-denied" || event.error === "service-not-allowed") {
        showSystemNotice(t("micPermissionDenied"));
      } else if (event.error === "no-speech") {
        showSystemNotice(t("micNoSpeech"));
      } else if (event.error !== "aborted") {
        // "aborted"はユーザー自身がマイクボタンを再タップして停止した場合に発生し、
        // エラーとして通知する必要はない。
        showSystemNotice(t("micError"));
      }
    };

    recognition.onend = function () {
      stopListeningUi();
    };

    el.micBtn.addEventListener("click", function () {
      if (state.listening) {
        recognition.stop();
        return;
      }
      // STEP04-H-4-B ■6: 許可待ち(onstartが発火する前)の連打による多重start()呼び出しを
      // 防止する(onstartでのみmicBusyをfalseへ戻すため、許可待ち中の再タップは無視する)。
      if (state.micBusy) return;
      // STEP04-H-4-B ■5: 音声入力は初回タップでは開始せず、まず案内(showSystemNotice)のみを
      // 表示して録音を開始しない。お客様がその案内を見てから改めてタップした時点でのみ
      // 実際にrecognition.start()を呼ぶ(「表示しただけで同意取得完了とは判断しない」という
      // 方針どおり、案内と実際の開始を明確に2段階に分ける)。セッション中1回のみ表示する。
      if (!state.micPrivacyNoticeShown) {
        state.micPrivacyNoticeShown = true;
        showSystemNotice(t("micPrivacyNotice") + " " + t("micTapAgainToStart"));
        return;
      }
      // ■11②③④: マイクボタン押下→(ブラウザがマイク許可を求める)→認識開始。
      // お客様の操作なしに録音を開始することはない(クリックハンドラ内でのみstart()を呼ぶ)。
      state.micBusy = true;
      recognition.lang = state.voiceLang;
      try {
        recognition.start();
      } catch (err) {
        // 短時間に連続してstart()を呼んだ場合等、ブラウザによっては例外を投げることがある。
        stopListeningUi();
      }
    });

    el.voiceLangBadge.addEventListener("click", function (e) {
      // STEP04-E-1-A ■5: mic-btnの入れ子から独立したため、構造的には不要になったが、
      // 保険として維持する(他要素のクリックへ誤って伝播させないための既存パターンを踏襲)。
      e.stopPropagation();
      state.voiceLangManualOverride = true;
      state.voiceLang = state.voiceLang === "ja-JP" ? "en-US" : "ja-JP";
      renderStaticText();
    });
  }
  // SpeechRecognition非対応ブラウザでは、マイクボタンは最初からgbc-hiddenのまま
  // (HTML側の初期クラス)で、クリックリスナー自体も登録しない。文字入力のみで従来どおり利用できる。

  function renderRelatedAndCta(json) {
    var html = "";
    // STEP03-D-2■E: サーバー側(chat.ts)で最大3件に制限済みだが、念のためクライアント側でも
    // 防御的に上限を掛ける。関連記事が無い場合はセクション自体を描画しない。
    var related = Array.isArray(json.relatedArticles) ? json.relatedArticles.slice(0, 3) : [];
    if (related.length > 0) {
      html += '<div class="gbc-related"><strong>' + escapeHtml(t("related")) + "</strong><ul>";
      related.forEach(function (a) {
        var url = a && typeof a.url === "string" ? a.url : "";
        if (!url) return;
        // STEP03-A-2で修正: titleが空の場合にURL(スラッグが見える文字列)をそのまま表示していた。
        // AIにタイトルを推測させる設計にはせず、信頼できるメタデータのtitleがない場合は
        // 汎用的な固定ラベル("関連記事"/"Related article")を表示する(URLをテキストとして出さない)。
        var label = a.title && String(a.title).trim().length > 0 ? a.title : t("relatedFallbackTitle");
        html += '<li><a class="gbc-related-link" href="' + escapeHtml(url) + '" target="_blank" rel="noopener">' + escapeHtml(label) + "</a></li>";
      });
      html += "</ul></div>";
    }
    // STEP04-B■5: json.links(予約CTAとは別の一般案内リンク)を参照し、許可済みID(maps/menu/instagram)
    // のみボタン化する。CTA行より先に描画し、予約を暗に促す表現にはしない(見出し等は付けず、
    // 単なる情報リンクとして提示する)。
    var linkIds = Array.isArray(json.links)
      ? json.links.filter(function (id) {
          return Object.prototype.hasOwnProperty.call(LINK_DEFS, id);
        })
      : [];
    if (linkIds.length > 0) {
      html += '<div class="gbc-links-row">';
      linkIds.forEach(function (id) {
        var ldef = LINK_DEFS[id];
        var lhref = state.lang === "ja" ? ldef.hrefJa : ldef.hrefEn;
        html +=
          '<a class="gbc-link-btn" href="' +
          escapeHtml(lhref) +
          '"' +
          (ldef.external ? ' target="_blank" rel="noopener"' : "") +
          ">" +
          escapeHtml(t(ldef.labelKey)) +
          "</a>";
      });
      html += "</div>";
    }
    // STEP03-D-2■C: json.ctaを参照し、許可済みID(tel/tabelog/instagram)のみボタン化する。
    // 配列が無い・空・未知の値のみの場合はCTA行自体を描画しない(以前の無条件表示には戻さない)。
    var ctaIds = Array.isArray(json.cta)
      ? json.cta.filter(function (id) {
          return Object.prototype.hasOwnProperty.call(CTA_DEFS, id);
        })
      : [];
    if (ctaIds.length > 0) {
      html += '<div class="gbc-cta-row">';
      ctaIds.forEach(function (id) {
        var def = CTA_DEFS[id];
        var href = state.lang === "ja" ? def.hrefJa : def.hrefEn;
        html +=
          '<a class="gbc-cta-btn" href="' +
          escapeHtml(href) +
          '"' +
          (def.external ? ' target="_blank" rel="noopener"' : "") +
          ">" +
          escapeHtml(t(def.labelKey)) +
          "</a>";
      });
      html += "</div>";
    }
    // ③-B Experience First: 「価格はこちら/View Pricing」。提案回答で価格を非表示にしたとき(固定Q&A経路)
    // のみ、サーバーが json.pricing.priceAnswer(正式価格の回答)を同梱する。押下でクライアント側に表示し、
    // 追加のAPI通信・Turnstile再認証・API原価を発生させない。安全回答(緊急時・アレルギー)では
    // サーバーが pricing を返さないため、ここは発火しない(価格ボタンを出さない)。
    if (json.pricing && json.pricing.available === true && typeof json.pricing.priceAnswer === "string" && json.pricing.priceAnswer) {
      var priceLabel = state.lang === "ja" ? "価格はこちら" : "View Pricing";
      html +=
        '<div class="gbc-price-row">' +
        '<button type="button" class="gbc-price-btn">' + escapeHtml(priceLabel) + "</button>" +
        '<div class="gbc-price-answer" hidden>' + escapeHtml(json.pricing.priceAnswer).replace(/\n/g, "<br>") + "</div>" +
        "</div>";
    }
    return html;
  }

  // ③-B: 価格確認ボタンの押下で、同梱済みの正式価格(json.pricing.priceAnswer)をクライアント側で表示する
  // (再送信・Turnstile再認証・API通信なし)。安全回答では価格ボタン自体が描画されないため発火しない。
  el.messages.addEventListener("click", function (e) {
    var btn = e.target && e.target.closest ? e.target.closest(".gbc-price-btn") : null;
    if (!btn) return;
    if (isSafetyContext(btn)) return;
    var row = btn.parentNode;
    var ans = row ? row.querySelector(".gbc-price-answer") : null;
    if (ans) ans.hidden = false;
    btn.setAttribute("disabled", "disabled");
    sendGa4Event("gbc_ai_pricing_click", { lang: state.lang, traffic_medium: TRAFFIC_MEDIUM });
  });

  // STEP04-D ■6: 回答後の「関連質問」。サーバーが固定Q&A経路で一致した場合のみ返すjson.fixed_qa_idを
  // キーに、公開マニフェスト(FIXED_QA_MANIFEST_BY_ID)からrelatedNextIdsを解決して表示する。
  // 新たなOpenAI API通信は発生しない(既存の静的マニフェストの参照のみ)。安全性回答(緊急時・
  // アレルギー固定回答・出力防御による差し替え)ではサーバーがfixed_qa_idを返さないため、
  // このセクション自体が表示されない(■6で明示的に要求された挙動)。
  function renderNextQuestions(fixedQaId) {
    if (!fixedQaId) return "";
    var entry = FIXED_QA_MANIFEST_BY_ID[fixedQaId];
    if (!entry || !Array.isArray(entry.relatedNextIds)) return "";
    var nextEntries = [];
    var seen = {};
    entry.relatedNextIds.forEach(function (id) {
      // 重複・無効なID(マニフェストに存在しないID)を除外する。
      if (seen[id]) return;
      var next = FIXED_QA_MANIFEST_BY_ID[id];
      if (!next) return;
      seen[id] = true;
      nextEntries.push(next);
    });
    nextEntries = nextEntries.slice(0, 3); // ■6: 関連質問は原則2〜3件程度。
    if (nextEntries.length === 0) return "";

    var html = '<div class="gbc-next-q"><span class="gbc-next-q-label">' + escapeHtml(t("nextQuestionsLabel")) + "</span>";
    html += '<div class="gbc-next-q-chips">';
    nextEntries.forEach(function (e) {
      var qText = state.lang === "ja" ? e.questionJa : e.questionEn;
      html +=
        '<button type="button" class="gbc-chip gbc-next-q-chip" data-fixed-qa-id="' +
        escapeHtml(e.id) +
        '">' +
        escapeHtml(qText) +
        "</button>";
    });
    html += "</div></div>";
    return html;
  }

  // STEP6①: 読み込み失敗(error)・成功(load)のいずれも、同一<img>要素につき最大1回のみGA4へ
  // 送信する(dataset.ga4LoadSentフラグで重複計測を防止)。errorイベントはバブリングしないため
  // 従来どおりcapture(第3引数true)でel.messages側に委譲する(loadイベントも同様に扱う)。
  function sendPhotoLoadResultOnce(target, status) {
    if (!target || !target.dataset || target.dataset.ga4LoadSent === "1") return;
    target.dataset.ga4LoadSent = "1";
    // STEP7補足(P1①): 共通の安全回答判定(isSafetyContext)で送信可否を決める。構造上、
    // 安全回答には写真カード自体が挿入されないため従来も発火し得なかったが、UIの構造
    // だけに依存しない多重防御として明示的なチェックを追加する。
    if (isSafetyContext(target)) return;
    var imageId = target.getAttribute("data-image-id") || "";
    var params = { lang: state.lang, image_status: status, traffic_medium: TRAFFIC_MEDIUM };
    if (imageId) params.image_id = imageId;
    sendGa4Event("gbc_ai_photo_load_result", params);
  }

  // 写真カードの<img>のerrorイベントはバブリングしないため、capture(第3引数true)で
  // el.messages側に委譲する。読み込み失敗時はカード自体を非表示にし、回答本文・CTA・
  // 関連記事・フィードバックはそのまま維持する。src再設定等のリトライは一切行わない
  // (無限再読み込みの防止)。GA4への失敗計測は、カードを削除する前に実施する。
  el.messages.addEventListener(
    "error",
    function (e) {
      var target = e.target;
      if (!target || !target.classList || !target.classList.contains("gbc-image-card-img")) return;
      sendPhotoLoadResultOnce(target, "load_fail");
      var card = target.closest(".gbc-image-card");
      if (card) card.remove();
    },
    true
  );

  // STEP6①: loadイベントもerrorと同様にバブリングしないため、captureで委譲する
  // (読み込み成功の計測のみ、表示内容・レイアウトには一切影響しない)。
  el.messages.addEventListener(
    "load",
    function (e) {
      var target = e.target;
      if (!target || !target.classList || !target.classList.contains("gbc-image-card-img")) return;
      sendPhotoLoadResultOnce(target, "load_success");
    },
    true
  );

  // STEP6①: 「実際にブラウザで写真が表示されたこと」を、読み込み成功とは別の信号として計測する
  // (表示領域(ビューポート)への到達、IntersectionObserver使用)。1要素につき最大1回のみ送信し
  // (dataset.ga4DisplaySentフラグ)、観測後はunobserveする。IntersectionObserver非対応の
  // 古いブラウザでは単に計測しない(機能自体やレイアウトには影響しない、安全なno-op)。
  var photoDisplayObserver =
    typeof IntersectionObserver === "function"
      ? new IntersectionObserver(
          function (entries) {
            for (var i = 0; i < entries.length; i++) {
              var entry = entries[i];
              if (!entry.isIntersecting) continue;
              var target = entry.target;
              photoDisplayObserver.unobserve(target);
              if (!target.dataset || target.dataset.ga4DisplaySent === "1") continue;
              target.dataset.ga4DisplaySent = "1";
              if (isSafetyContext(target)) continue; // STEP7補足(P1①): 共通の安全回答判定。
              var imageId = target.getAttribute("data-image-id") || "";
              var params = { lang: state.lang, image_status: "displayed", traffic_medium: TRAFFIC_MEDIUM };
              if (imageId) params.image_id = imageId;
              sendGa4Event("gbc_ai_photo_load_result", params);
            }
          },
          { threshold: 0.5 }
        )
      : null;

  // 写真カードはaddMessage()経由でel.messagesへ動的挿入されるため、MutationObserverで
  // 新規追加された.gbc-image-card-imgを検知し、表示監視の対象に追加する
  // (既存のaddMessage()自体の実装・戻り値は変更していない)。
  if (photoDisplayObserver && typeof MutationObserver === "function") {
    new MutationObserver(function (mutations) {
      for (var m = 0; m < mutations.length; m++) {
        var added = mutations[m].addedNodes;
        for (var n = 0; n < added.length; n++) {
          var node = added[n];
          if (!node.querySelectorAll) continue;
          var imgs = node.classList && node.classList.contains("gbc-image-card-img") ? [node] : node.querySelectorAll(".gbc-image-card-img");
          for (var k = 0; k < imgs.length; k++) photoDisplayObserver.observe(imgs[k]);
        }
      }
    }).observe(el.messages, { childList: true, subtree: true });
  }

  // 関連質問チップはAI回答のHTML(innerHTML)に動的挿入されるため、個別にリスナーを付けず
  // el.messages側でイベント委譲する(メッセージ履歴全体に対して1つのリスナーで済む)。
  el.messages.addEventListener("click", function (e) {
    var target = e.target;
    if (!target || !target.classList || !target.classList.contains("gbc-next-q-chip")) return;
    var id = target.getAttribute("data-fixed-qa-id");
    var entry = id && FIXED_QA_MANIFEST_BY_ID[id];
    if (!entry) return;
    sendFixedQaQuestion(entry);
  });

  // STEP04-E-A ■7/■8: 回答品質評価。既存のPOST /api/feedback(chat_log_id・session_id・ratingのみ、
  // 質問原文・回答原文・個人情報・健康情報は一切送信しない)をそのまま再利用する。回答ごとの任意評価、
  // 評価を強制しない、送信中/送信成功後はボタンを無効化し二重送信・重複評価を防ぐ(サーバー側でも
  // feedback_rating IS NULLの条件でfirst-vote-winsの多重防御が入っている、src/handlers/feedback.ts参照)。
  function renderFeedback(json) {
    // 安全回答(アレルギー・緊急時・出力防御による差し替え)・回答IDが存在しない回答(フォールバック等)
    // では評価UI自体を描画しない。文字列判定ではなく、サーバー側の判定結果(safety_response)と
    // 回答IDの有無のみで判断する(■9の要求どおり)。
    // STEP04-H-3-A: サーバー側がHMAC署名付きトークン(json.feedback_token)を発行した場合のみ
    // 評価UIを描画する。トークンが無い場合(安全回答・秘密鍵未設定環境・ログ記録失敗等)は
    // 送信しても必ず403/503になるため、UI自体を表示しない(ユーザーに無駄な操作をさせない)。
    if (
      !json ||
      typeof json.chat_log_id !== "string" ||
      !json.chat_log_id ||
      json.safety_response === true ||
      typeof json.feedback_token !== "string" ||
      !json.feedback_token
    )
      return "";
    return (
      '<div class="gbc-feedback" data-chat-log-id="' +
      escapeHtml(json.chat_log_id) +
      '" data-feedback-token="' +
      escapeHtml(json.feedback_token) +
      '">' +
      '<span class="gbc-feedback-prompt">' +
      escapeHtml(t("feedbackPrompt")) +
      "</span>" +
      '<div class="gbc-feedback-buttons">' +
      '<button type="button" class="gbc-feedback-btn" data-rating="1">' +
      escapeHtml(t("feedbackHelpful")) +
      "</button>" +
      '<button type="button" class="gbc-feedback-btn" data-rating="-1">' +
      escapeHtml(t("feedbackNotResolved")) +
      "</button>" +
      "</div>" +
      "</div>"
    );
  }

  // 評価ボタンもAI回答のHTMLに動的挿入されるため、el.messages側でイベント委譲する。
  el.messages.addEventListener("click", function (e) {
    var target = e.target;
    if (!target || !target.classList || !target.classList.contains("gbc-feedback-btn")) return;
    if (target.disabled) return; // 送信中・送信済みボタンの二重送信防止。
    var container = target.closest(".gbc-feedback");
    if (!container) return;
    var chatLogId = container.getAttribute("data-chat-log-id");
    // STEP04-H-3-A: サーバーが発行したHMAC署名付きトークンをそのまま送信する(評価APIの
    // セッション所有権検証に必須、src/lib/feedbackToken.ts・src/handlers/feedback.ts参照)。
    var feedbackToken = container.getAttribute("data-feedback-token");
    var rating = parseInt(target.getAttribute("data-rating"), 10);
    if (!chatLogId || !feedbackToken || (rating !== 1 && rating !== -1)) return;

    var buttonsRow = container.querySelector(".gbc-feedback-buttons");
    // 送信中は両方のボタンを即座に無効化する(クリック直後、応答を待たずに二重送信を防ぐ)。
    var buttons = buttonsRow ? buttonsRow.querySelectorAll(".gbc-feedback-btn") : [];
    for (var i = 0; i < buttons.length; i++) buttons[i].disabled = true;

    function showThanks() {
      container.innerHTML = '<span class="gbc-feedback-thanks">' + escapeHtml(t("feedbackThanks")) + "</span>";
      // STEP04-G ■9: renderFeedback()は安全回答(safety_response:true)・回答ID欠落の場合は
      // 評価UI自体を描画しないため、このイベントが安全回答について送信されることは構造的にない。
      // STEP7補足(P1①): UIの構造だけに依存しない多重防御として、共通の安全回答判定も追加する。
      if (isSafetyContext(container)) return;
      sendGa4Event("gbc_ai_answer_feedback", {
        lang: state.lang,
        rating: rating === 1 ? "positive" : "negative",
        traffic_medium: TRAFFIC_MEDIUM,
        link_location: photoLinkLocation(container),
      });
    }

    fetch(FEEDBACK_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_log_id: chatLogId, session_id: state.sessionId, rating: rating, token: feedbackToken }),
    })
      .then(function (res) {
        if (res.status === 200) {
          // 実際に送信が成功した場合のみ感謝表示を出す(既に評価済みのalready_rated:trueも
          // クライアントにとっては安全な成功として扱い、同じ感謝表示にする)。
          showThanks();
        } else {
          // 送信失敗(評価対象が見つからない等)。質問自体には影響しないため、ボタンを再度
          // 有効化し、安全に再試行できる状態に戻す(エラー表示はしない、控えめな失敗処理)。
          for (var i2 = 0; i2 < buttons.length; i2++) buttons[i2].disabled = false;
        }
      })
      .catch(function () {
        for (var i3 = 0; i3 < buttons.length; i3++) buttons[i3].disabled = false;
      });
  });

  // STEP04-G ■9: 関連記事・一般案内リンク・予約CTAのクリックをGA4へ送信する(アンカー要素は
  // renderRelatedAndCta()がHTML文字列として動的挿入するため、既存の評価ボタンと同じ
  // イベント委譲パターンをel.messagesに追加する。href・質問文・回答文は一切送信しない)。
  el.messages.addEventListener("click", function (e) {
    var target = e.target && e.target.closest ? e.target.closest("a") : null;
    if (!target) return;
    // STEP7補足(P1①): UIの構造だけに依存しない多重防御。安全回答では関連記事/CTA/一般案内
    // リンクのいずれも描画されないため構造的に発火し得ないが、共通の安全回答判定を明示する。
    if (isSafetyContext(target)) return;
    var href = target.getAttribute("href") || "";
    if (target.classList.contains("gbc-related-link")) {
      sendGa4Event("gbc_ai_related_article_click", { lang: state.lang, traffic_medium: TRAFFIC_MEDIUM, link_location: photoLinkLocation(target) });
    } else if (target.classList.contains("gbc-cta-btn")) {
      // tel/tabelog/instagramのいずれも予約意図のクリックとして1つのイベントにまとめる
      // (taxonomy11限定で表示される既存のCTA行、どのボタンでも来店・予約の意図は同じため)。
      sendGa4Event("gbc_ai_reservation_cta_click", { lang: state.lang, traffic_medium: TRAFFIC_MEDIUM, link_location: photoLinkLocation(target) });
    } else if (target.classList.contains("gbc-link-btn")) {
      if (href.indexOf("instagram.com") !== -1) {
        sendGa4Event("gbc_ai_instagram_click", { lang: state.lang, traffic_medium: TRAFFIC_MEDIUM });
      } else if (href.indexOf("google.com/maps") !== -1) {
        sendGa4Event("gbc_ai_maps_click", { lang: state.lang, traffic_medium: TRAFFIC_MEDIUM });
      } else {
        sendGa4Event("gbc_ai_menu_link_click", { lang: state.lang, traffic_medium: TRAFFIC_MEDIUM });
      }
    }
  });

  // STEP03-A-2で追加: 表示確認用のモック応答モード。URLに?mock=1を付けた場合のみ有効になり、
  // OpenAI APIへの新規通信を発生させずにUI(長文回答・関連記事・CTA・スクロール位置等)を検証できる。
  // 既定では無効(通常どおり実APIを呼ぶ)。
  var MOCK_MODE = /(?:^|[?&])mock=1(?:&|$)/.test(window.location.search);

  // STEP04-A-2■2で発見・修正: 以前はmockResponse()がどのカテゴリーを選んでも常に同じ
  // ハンドドリップコーヒーの固定文を返していた(例: 「読書」を選んでもハンドドリップの説明が
  // 表示される)。さらにその固定文自体が、STEP03-D-6bで正式に訂正したはずの旧情報
  // 「全30種類からお好みの一杯をお選びいただけます」を含んでいた(モック専用の文字列のため、
  // 知識データ側の修正が反映されていなかった)。カテゴリーごとに正式知識データ(Ver.2.0、
  // gbc-basic-info-v2.0-final-20261129.md)と整合する内容のモック回答を個別に用意する。
  // あくまで表示確認用の固定文であり、実際の回答精度はSTEP03-D-12等の実API検証で別途確認する。
  var MOCK_ANSWERS = {
    coffee: {
      ja: "本日の自家焙煎ハンドドリップコーヒーは1,580円（税込）です。バリスタが厳選した本日のコーヒー豆4種（フルーティ、マイルド、ビター、デカフェ）から、お好みの一杯をお選びいただけます。なお「厳選30種類」は自家焙煎の総レパートリーを表すブランド情報で、本日ご注文いただける4種とは別の情報です。",
      en: "Today's House-Roasted Hand-Drip Coffee is ¥1,580 (tax included). Choose your preferred cup from four coffee selections carefully chosen by our baristas for today: Fruity, Mild, Bitter, or Decaf. Our \"30 varieties\" is brand-level information about our total roasting repertoire, separate from today's 4 orderable selections.",
      categories: ["01"],
    },
    menu_drinks: {
      ja: "STANDARD COFFEEは、後味スッキリコールドブリュー、アメリカーノ、エスプレッソ、カフェラテ、カプチーノ、マキアート、フラットホワイトの全7種類、各1,180円（税込）でご用意しております。",
      en: "Our STANDARD COFFEE selection includes Refreshing Cold Brew, Americano, Espresso, Caffe Latte, Cappuccino, Macchiato, and Flat White — 7 items, each ¥1,180 (tax included).",
      categories: ["02"],
      links: ["menu"],
    },
    menu_food_sets: {
      ja: "フードはグルテンフリーセレクトワンプレート1,680円、ヴィーガンワンプレート2,180円、サンドイッチ1,380〜1,680円を11:00〜17:00にご提供しております。セットはGBCスペシャルセット3,980円（デカフェ不可）やプレミアムセット4,980円（デカフェ可）などをご用意しております。ヴィーガンのワンプレートは、プレミアムセットやアニバーサリーセット（6,980円・記念日限定・要事前予約）でもグルテンフリーのワンプレートに代えてお選びいただけます。",
      en: "We serve the gluten-free select one-plate (¥1,680), the Vegan One Plate (¥2,180), and sandwiches (¥1,380–¥1,680) from 11:00–17:00. Set options include the GBC Special Set (¥3,980, no decaf) and the Premium Set (¥4,980, decaf available). The vegan plate can also be chosen within the Premium Set or the reservation-only Anniversary Set (¥6,980, for special occasions) in place of the gluten-free plate.",
      categories: ["02", "03"],
      links: ["menu"],
    },
    menu_bakery: {
      ja: "ベーカリー・デザートは自家製米粉フォカッチャやしっとりチョコブラウニー、アップルパイ等が980円、和の彩りアイスクリームや和のヴィーガンスイーツ（抹茶寒天・小豆・きな粉ボール等）が780円でご用意しております。",
      en: "Our bakery & dessert selection includes house-made rice-flour focaccia, chocolate brownie, and apple pie at ¥980, and our Japanese-style ice cream and Japanese-inspired vegan sweets (matcha agar jelly, azuki beans, kinako balls) at ¥780.",
      categories: ["02"],
      links: ["menu"],
    },
    // STEP04-B/D-B: 8つの来店目的モックを、拡充済みの正式知識データ(usage_scene系レコード)と
    // 一致する内容に全面的に書き直す。①GBCならではの特徴②メリット③具体的な利用シーンの
    // 3要素を自然な文章に盛り込み、事務的な「ご利用いただけます」で終える旧文言を廃止する。
    exp_pet: {
      // STEP04-H-3-B: 旧文言「リードの着用が必須です」/「A leash must be worn at all times」は
      // 一次資料(gbc-fan-site public/pets/index.html)と異なるAND/断定表現だったため、
      // 正式知識データ(pet_policy)と同じOR条件の文言に修正した(表示確認専用モックのみ、
      // 実バックエンドの回答内容には影響しない)。
      ja: "店内全席でペット同伴が可能です。大型犬も同伴いただけます。ホテルラウンジのような落ち着いた空間で、愛犬とゆったり過ごせるのがGBCならではの魅力です。店内ではリードの着用、またはキャリー・カートでの管理をお願いします。店内でペットカートもご利用いただけます。愛犬との特別な時間には、無料のチェキ撮影サービスで思い出を残すこともできます。",
      en: "Pets are welcome at all seats inside the cafe, including large dogs. What makes GBC special is the chance to relax with your dog in a calm, hotel-lounge-like atmosphere. Please keep your pet on a leash or in a pet carrier or stroller while inside the cafe, and pet carts may be used inside the cafe. For a lasting memory with your dog, a complimentary instant photo service is also available.",
      categories: ["04"],
    },
    exp_lunch: {
      ja: "ホテルラウンジのような落ち着いた空間で、コーヒーとお食事を愉しめるランチタイムのご利用にもおすすめです。グルテンフリーセレクトワンプレート（1,680円）、ヴィーガンワンプレート（2,180円）、サンドイッチ（1,380〜1,680円）を11:00〜17:00にご提供しております。おすすめはグリルチキンのグルテンフリーセレクトワンプレートです。ヴィーガンのワンプレートはプレミアムセットやアニバーサリーセットでもお選びいただけます。",
      en: "We welcome guests looking for a relaxed lunch — enjoying coffee and a meal in a calm, hotel-lounge-like setting. The gluten-free select one-plate (¥1,680), the Vegan One Plate (¥2,180), and sandwiches (¥1,380–¥1,680) are served 11:00–17:00. Our recommendation is the gluten-free select one-plate with grilled chicken. The vegan plate can also be chosen within the Premium Set or the Anniversary Set.",
      categories: ["03"],
    },
    exp_anniversary: {
      ja: "店名看板のない隠れ家のような空間で、非日常的な特別な時間をお過ごしいただけるのがGBCならではの魅力です。ホテルラウンジを思わせる落ち着いた雰囲気の中、選べる乾杯ドリンク付きのスペシャルセットやプレミアムセットもご用意しており、大切な方との記念日・誕生日にふさわしいひとときをお楽しみいただけます。",
      en: "What makes GBC special for marking an anniversary or birthday is its hidden, unmarked setting — a non-ordinary space with the calm atmosphere of a hotel lounge. Our Special and Premium Sets, each including a choice of welcome drink, make for a fitting way to spend meaningful time with someone special.",
      categories: ["05"],
    },
    exp_joshikai: {
      ja: "ご友人とのランチやカフェタイムに。お食事やデザート、ハンドドリップコーヒーを愉しみながら、ゆっくりと会話をお愉しみいただけます。ご利用時間は平日150分、休日120分が目安です。",
      en: "A relaxed spot for lunch or a cafe break with friends. Enjoy a meal, dessert, and hand-drip coffee while taking time to catch up. Seating time is approximately 150 minutes on weekdays and 120 minutes on designated holidays.",
      categories: ["03"],
    },
    exp_business: {
      ja: "ホテルラウンジのような洗練された空間でお打ち合わせができるのがGBCの魅力です。大切なお客様へのおもてなしとして、自家焙煎のハンドドリップコーヒーをご用意できるのも強みです。無料Wi-Fiと壁側の全席電源をご用意しておりますので、ビジネスランチを兼ねたご利用にも適しています。",
      en: "GBC offers a refined, hotel-lounge-like setting for business meetings. Being able to serve house-roasted hand-drip coffee is a nice touch of hospitality when meeting an important guest. With free Wi-Fi and power outlets at every wall seat, it also works well for a business lunch.",
      categories: ["10"],
    },
    exp_pcwork: {
      ja: "無料Wi-Fiをご用意しており、壁側の全席に電源を設置しております。ご利用時間は平日2時間30分、休日2時間までが目安です。お好みのコーヒーとともに、落ち着いた空間でお仕事やPC作業をお過ごしいただけます。",
      en: "Free Wi-Fi is available, with power outlets at every seat along the walls. Seating time is up to approximately 2.5 hours on weekdays and 2 hours on designated holidays. Enjoy your coffee of choice while you work or focus on a laptop in a calm setting.",
      categories: ["10"],
    },
    exp_reading: {
      ja: "お一人でゆっくりと読書を愉しむ時間にも。香り豊かなハンドドリップコーヒーとともに、日常から少し離れた穏やかなひとときをお過ごしいただけます。ご利用時間は平日150分、休日120分が目安です。",
      en: "A quiet place to enjoy some time alone with a book. Pair a fragrant cup of hand-drip coffee with a calm pause away from the everyday. Seating time is approximately 150 minutes on weekdays and 120 minutes on designated holidays.",
      categories: ["10"],
    },
    exp_travel: {
      ja: "北参道駅・原宿駅からアクセスしやすく、東京観光の合間に立ち寄りやすいのがGBCの魅力です。自家焙煎のハンドドリップコーヒーで旅の合間のひとときをお楽しみいただけるほか、英語メニュー、グルテンフリー・ヴィーガンのお食事もご用意しておりますので、海外からのお客様にも安心してご利用いただけます。70種類以上のキャッシュレス決済にも対応しております。",
      en: "Conveniently located near Kitasando and Harajuku stations, GBC is an easy stop during your time sightseeing in Tokyo. Enjoy a cup of our house-roasted hand-drip coffee, and with an English menu plus gluten-free and vegan options, international guests can relax and enjoy their visit with ease. We also accept more than 70 types of cashless payment.",
      categories: ["13"],
    },
    // STEP04-A-4■2で補正: ユーザー指定の新文言(商品の列挙を見やすく整理)を採用しつつ、
    // 正式知識データ(gluten_free_support)にある重度アレルギーへの注意事項は削除しないよう
    // 文末に維持する(ユーザー指定文には当該文が含まれていなかったため、両方の指示を
    // 満たす形で統合した。詳細はSTEP04-A-4の報告を参照)。
    dietary_gluten: {
      ja:
        "当店では、グルテンフリーのお食事やスイーツをご用意しております。\n\n" +
        "・グルテンフリーセレクトワンプレート\n・きのことトマトの自家製米粉フォカッチャ\n・バリスタが作るしっとりチョコブラウニー\n\n" +
        "などをお愉しみいただけます。その他の商品につきましては、店舗へ直接お問い合わせください。\n\n" +
        "なお、当店はアレルギー対応の専門店ではございません。共通の厨房・調理器具を使用しているため、アレルギー物質の混入を完全に防ぐことはできません。安全を最優先に考え、重度のアレルギーをお持ちのお客様は、ご自身の体調に合わせて慎重にご判断くださいますようお願いいたします。",
      en:
        "We offer a selection of gluten-free dishes and sweets, including:\n\n" +
        "- The gluten-free select one-plate\n- House-made rice-flour focaccia with mushroom and tomato\n- Our barista-made moist chocolate brownie\n\n" +
        "Please contact the cafe directly to confirm other items.\n\n" +
        "Please note that we are not a cafe specializing in allergy-friendly dining — as we use shared kitchen facilities and equipment, we cannot fully prevent trace allergen contact. For your safety, if you have a severe allergy, please take your own condition into account and use your best judgment before dining with us.",
      categories: ["06"],
    },
    dietary_vegan: {
      ja: "植物性食材を使ったヴィーガンワンプレート（2,180円）をご用意しております。高野豆腐を練り込んだ大豆ハンバーグに、旬野菜と自家製米粉フォカッチャを添えた一皿で、サイドディッシュ（きのこのビネガーワインソテー／旬野菜のソテー／ブロッコリーのソテーから1つ）と自家製ソース（オニオンソイソース／テリヤキソースから1つ）をお選びいただけます。抹茶寒天・小豆・きな粉ボールを使った和のヴィーガンスイーツ（780円）もございます。プレミアムセット（4,980円）やアニバーサリーセット（6,980円・記念日限定・要事前予約）では、グルテンフリーのワンプレートに代えてヴィーガンのワンプレートをお選びいただけます。",
      en: "We offer a plant-based Vegan One Plate (¥2,180) — a soy patty made with koya-dofu, served with seasonal vegetables and house-made rice flour focaccia, with your choice of side dish (sautéed mushrooms, seasonal vegetables, or broccoli) and house-made sauce (onion soy or teriyaki). Japanese-inspired vegan sweets (¥780) with matcha agar jelly, sweet azuki beans, and kinako balls are also available. The vegan plate can also be chosen within the Premium Set (¥4,980) or the reservation-only Anniversary Set (¥6,980, for special occasions) in place of the gluten-free plate.",
      categories: ["07"],
    },
    // STEP04-A-2■2: 実際のサーバー側(allergyPolicy.ts)と同じ固定文言をモックでも再現し、
    // OpenAI APIを呼ばない安全性優先の経路であることを表示確認できるようにする(cta:[]も同様)。
    dietary_allergy: {
      ja: "当店はアレルギー対応専門店ではございません。共通の調理設備や器具を使用しているため、アレルギー物質の混入（コンタミネーション）を完全に防ぐことはできません。\n\n安全性を考慮し、重度の食物アレルギーをお持ちのお客様には、当店のご利用をおすすめしておりません。\n\n食物アレルギーをお持ちのお客様は、ご来店前に店舗へ直接お問い合わせください。\n\n電話番号：03-6447-0681",
      en: "We are not a cafe specializing in allergy-friendly dining. As we use shared kitchen facilities and equipment, we cannot guarantee the absence of allergens or cross-contact.\n\nFor your safety, we do not recommend dining at our cafe if you have severe food allergies.\n\nIf you have any food allergies, please contact us directly before visiting.\n\nTel: 03-6447-0681",
      categories: ["08"],
    },
    coffee_experience: {
      ja: "焙煎体験・ハンドドリップ体験を毎月開催しております。定員4〜8名、参加費は4つのコースから選択いただけます。詳細・ご予約はInstagram DM（@green.beanscoffee）からお問い合わせください。",
      en: "We hold monthly roasting and hand-drip workshops, with 4–8 participants per session and a fee depending on one of four course options. Details and bookings are available via Instagram DM (@green.beanscoffee).",
      categories: ["09"],
      links: ["instagram"],
    },
    // STEP04-B追加指示: ユーザー指定の公式スクリプト(店舗紹介文・営業時間・休業日→Instagram案内・
    // 郵便番号から始まる正式な住所・5駅の徒歩分数)に合わせて全面的に書き直し。Googleマップ・公式
    // Instagramへの導線はテキスト中の生URLではなく、下部の一般案内リンク(json.links)で提示する。
    store_info: {
      ja:
        "GREEN BEANS COFFEEは、北参道・千駄ヶ谷に佇む、店名看板のない自家焙煎コーヒー専門店です。ホテルラウンジのような落ち着いた空間で、上質なひとときをお愉しみいただけます。\n\n" +
        "営業時間：10:30〜18:30（L.O. 18:00）\n定休日：不定休（休業日は公式Instagramにてお知らせしております）\n\n" +
        "〒151-0051 東京都渋谷区千駄ヶ谷3-30-1 RC APARTMENT 1階\n電話番号：03-6447-0681\n\n" +
        "最寄駅：北参道駅から徒歩約3分／千駄ヶ谷駅から徒歩約7分／国立競技場駅から徒歩約7分／代々木駅から徒歩約11分／原宿駅から徒歩約11分",
      en:
        "GREEN BEANS COFFEE is a house-roasting specialty coffee shop without a sign, nestled in the Kitasando / Sendagaya area. Enjoy a refined moment in a calm space reminiscent of a hotel lounge.\n\n" +
        "Hours: 10:30–18:30 (last order 18:00)\nClosed: irregular closing days (please check our official Instagram for closure dates)\n\n" +
        "1F RC APARTMENT, 3-30-1 Sendagaya, Shibuya-ku, Tokyo 151-0051\nTel: 03-6447-0681\n\n" +
        "Nearest stations: about 3 min walk from Kitasando Station / 7 min from Sendagaya Station / 7 min from Kokuritsu-Kyogijo Station / 11 min from Yoyogi Station / 11 min from Harajuku Station",
      categories: ["12"],
      links: ["maps", "instagram"],
    },
    // STEP04-A-2■2: 予約トピックはカテゴリー11に該当するため、モックでもcta表示を再現する。
    reserve: {
      ja: "ご予約は食べログ、お電話（03-6447-0681）、Instagram DM（@green.beanscoffee）のいずれかで承っております。なお、こちらのAIコンシェルジュでは予約の確定・空席確認はできません。",
      en: "Reservations are accepted via Tabelog, phone (03-6447-0681), or Instagram DM (@green.beanscoffee). Please note this AI concierge cannot confirm reservations or check real-time availability.",
      categories: ["11"],
      cta: ["tel", "tabelog", "instagram"],
    },
  };

  function mockResponse(lang, key) {
    var entry = key && MOCK_ANSWERS[key];
    if (!entry) {
      // STEP04-A-2■2: 未対応の自由入力に対しては、誤った具体的内容を返すより
      // 「モックモードである」ことを明示する中立な応答にする(実在する商品情報を推測で出さない)。
      return {
        answer:
          lang === "ja"
            ? "ご質問ありがとうございます。表示確認用のモックモードのため、入力内容に応じた詳細な回答は実APIでのみご確認いただけます。"
            : "Thanks for your question. This is a display-only mock mode, so a detailed answer tailored to your input is only available via the real API.",
        status: "resolved",
        categories: ["14"],
        cta: [],
        links: [],
        relatedArticles: [],
        safety_response: false,
      };
    }
    return {
      answer: lang === "ja" ? entry.ja : entry.en,
      status: "resolved",
      categories: entry.categories,
      cta: entry.cta || [],
      links: entry.links || [],
      relatedArticles: [],
      // STEP04-D-3 ■9: モックモードでもアレルギー安全性回答(dietary_allergy)の場合のみ
      // 常設予約ボタン非表示の動作確認ができるようにする(実送信内容・実APIには影響しない)。
      safety_response: key === "dietary_allergy",
    };
  }

  function sendMessage() {
    var message = el.input.value.trim();
    if (!message || (!MOCK_MODE && !state.turnstileToken) || state.sending) return;

    // STEP04-D ■4: 質問一覧(選択型接客)から選ばれた場合のみ設定されるfixed_qa_idヒント。
    // 手入力・文例挿入のみの送信ではnullのまま(IDだけで固定回答が確定するわけではなく、
    // サーバー側は送信文と登録済み質問文の完全一致も必須とする、既存の厳密一致方式のまま)。
    var fixedQaIdToUse = state.pendingFixedQaId;
    var mockEntryToUse = state.lastMockEntry;
    state.pendingFixedQaId = null;
    state.lastMockEntry = null;
    // STEP04-G ■9: この送信における入力方法を固定(質問原文は記録しない、text/voiceの区別のみ)。
    var inputMethodForThisMessage = state.inputMethod;
    state.inputMethod = "text"; // 次回入力の既定値に戻す(音声認識は使う度にonresultで再設定される)。

    state.sending = true;
    updateSendEnabled();
    addMessage("user", escapeHtml(message));
    el.input.value = "";
    collapseCategoryPanel(); // STEP03-A-2: 送信後はカテゴリーを折りたたみ、回答表示領域を優先する。

    var typing = document.createElement("div");
    typing.className = "gbc-typing";
    typing.innerHTML = "<span></span><span></span><span></span>";
    el.messages.appendChild(typing);
    el.messages.scrollTop = el.messages.scrollHeight;

    function handleResult(json) {
      typing.remove();
      var answerHtml = escapeHtml(json.answer || "");
      // STEP3(ビジュアルコンシェルジュ): 表示順序は①本文②写真カード③予約CTA④関連記事⑤評価の
      // 指示に基づき、写真カードを本文の直後・既存のCTA/関連記事ブロックより前に挿入する。
      // renderRelatedAndCta()内部の既存順序(関連記事→一般案内リンク→予約CTA)自体は、
      // 今回の指示(写真カード以外の既存順序は無断で変更しない)に従い変更していない。
      answerHtml += renderImageCard(json);
      answerHtml += renderRelatedAndCta(json);
      // STEP04-D ■6: json.fixed_qa_idはサーバーが固定Q&A経路で一致した場合のみ返す
      // (緊急時・アレルギー固定回答・出力防御による差し替えでは返されない)。
      answerHtml += renderNextQuestions(json.fixed_qa_id);
      // STEP04-E-A ■7: 回答品質評価UI。安全回答・回答ID欠落時はrenderFeedback内部で非表示になる。
      answerHtml += renderFeedback(json);
      addMessage("ai", answerHtml, { scrollToTop: true, isSafetyResponse: json.safety_response === true });
      // STEP04-D-3 ■9: 常設予約ボタンの表示状態をjson.safety_responseにそのまま同期する
      // (文字列判定ではなくサーバー側の判定結果のみを使う)。
      state.reserveButtonHidden = !!json.safety_response;
      applyReserveButtonVisibility();
      // STEP04-G ■9: 質問文・回答文は一切含めない。入力方法(text/voice)・言語・
      // 大まかな経路区別(固定QA一致有無/安全回答)のみを送信する。
      sendGa4Event("gbc_ai_message_sent", {
        lang: state.lang,
        input_method: inputMethodForThisMessage,
        response_source: json.safety_response ? "safety" : json.fixed_qa_id ? "fixed_qa" : "generative_ai",
        traffic_medium: TRAFFIC_MEDIUM,
      });
      // STEP6①: APIが画像情報を返したこと自体を、実際の表示(読み込み成否・表示到達)とは別の
      // 信号として送信する(1回答につき1回のみ、重複なし)。安全回答時は画像が構造的に提供
      // されないため"not_provided"がそのまま安全に送れる(安全性に関する分類情報の追加送信ではない)。
      // STEP7補足(P1①): 安全回答の場合はこのイベント自体を送らない(response_source="safety"
      // への畳み込みに留めず、taxonomy_id等の詳細情報を含むイベント全体を抑制する)。
      // json.safety_responseはサーバーの既存の安全回答判定結果そのものであり、フロントエンド
      // 側で質問文・回答文・キーワードを独自に再判定することはしない。
      if (json.safety_response === false) {
        var providedImageId = json.image && typeof json.image.imageId === "string" ? json.image.imageId : null;
        var photoProvidedParams = {
          lang: state.lang,
          response_source: json.fixed_qa_id ? "fixed_qa" : "generative_ai",
          image_status: json.image ? "provided" : "not_provided",
          traffic_medium: TRAFFIC_MEDIUM,
        };
        if (json.categories && json.categories.length > 0) photoProvidedParams.taxonomy_id = String(json.categories[0]);
        if (providedImageId) photoProvidedParams.image_id = providedImageId;
        sendGa4Event("gbc_ai_photo_provided", photoProvidedParams);
      }
    }

    if (MOCK_MODE) {
      // 実API通信を行わず、固定のモック応答を表示するのみ(表示確認専用)。
      // STEP04-A-2■2: どのカテゴリーボタンから送信されたかに応じたモック応答を返す
      // (lastMockKeyはfillAndFocus経由でのみ設定される。手入力時はnullのまま中立応答になる)。
      var mockKey = state.lastMockKey;
      state.lastMockKey = null;
      setTimeout(function () {
        var mockJson = mockResponse(state.lang, mockKey);
        // STEP04-D: 質問一覧から送信された場合、モックのfixed_qa_idとして選択したentry.idを
        // そのまま使い、関連質問チップの表示確認ができるようにする(表示確認専用、実送信内容・
        // 実APIの挙動には一切影響しない)。
        // STEP04-D-1 ■6で発見・修正: taxonomyId="08"(アレルギー)の質問は、実際のバックエンドでは
        // isFoodAllergySafetyQuestionによる安全性判定が固定Q&Aマッチングより先に実行されるため、
        // サーバーはfixed_qa_idを一度も返さない(関連質問・CTA・一般案内リンクを一切表示しない)。
        // このmockEntryToUseベースの表示確認がtaxonomyId="08"でも無条件にfixed_qa_idを
        // 設定してしまうと、実際には出ないはずの関連質問チップが見える誤った確認になってしまう
        // ため、安全性回答に該当する場合はモックでもfixed_qa_idを設定しない(実際の安全性優先の
        // 挙動を正しく再現する、表示のみの修正でセキュリティ判定自体には触れていない)。
        if (mockEntryToUse && mockEntryToUse.taxonomyId !== "08") mockJson.fixed_qa_id = mockEntryToUse.id;
        handleResult(mockJson);
        state.sending = false;
        updateSendEnabled();
      }, 400);
      return;
    }

    var tokenToUse = state.turnstileToken;
    resetTurnstile(); // トークンは1回使い切り。次の送信には新しい認証が必要（省略しない）。

    var requestBody = {
      session_id: state.sessionId,
      lang: state.lang,
      message: message,
      turnstile_token: tokenToUse,
    };
    if (fixedQaIdToUse) requestBody.fixed_qa_id = fixedQaIdToUse;

    fetch(API_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(requestBody),
    })
      .then(function (res) {
        return res.json().then(function (json) {
          return { status: res.status, json: json };
        });
      })
      .then(function (result) {
        if (result.status !== 200) {
          typing.remove();
          // STEP2(2026-12-07): 正常な利用制限(429)・認証切れ(403)をシステム不具合と区別し、
          // 利用者に状況が伝わる案内を出す。HTTPステータスはdevtoolsでも確認できるようconsoleにも出力。
          // 利用制限値・セキュリティ設定は変更していない(表示のみの最小修正)。
          var code = result.json && result.json.error;
          console.warn("GBC AI concierge: non-200 response", result.status, code || "");
          if (result.status === 429) addMessage("error", escapeHtml(t("errorRateLimit")));
          else if (result.status === 403) addMessage("error", escapeHtml(t("errorAuth")));
          else addMessage("error", escapeHtml(t("error")));
          return;
        }
        handleResult(result.json);
      })
      .catch(function () {
        typing.remove();
        addMessage("error", escapeHtml(t("error")));
      })
      .finally(function () {
        state.sending = false;
        updateSendEnabled();
      });
  }

  renderStaticText();
  updateSendEnabled();
})();
