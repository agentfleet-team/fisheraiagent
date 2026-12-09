(async () => {
  'use strict';

  const STRINGS = {
    en: {
      title: 'Poster copy',
      tagline: 'Describe the poster you need. Get a full copy draft built from your brief and your brand text.',
      settings: 'Settings',
      close: 'Close',
      save: 'Save',
      clear: 'Clear all',
      signIn: 'Sign in with Google',
      signOut: 'Sign out',
      gateSignIn: 'Sign in to use the poster tool.',
      gateNotInvited: 'This account is not invited yet. Ask AgentFleet to add your e-mail address.',
      gateUnavailable: 'The service could not be reached. Reload the page to try again.',
      storeHint: 'Everything here stays in this browser (browser storage). The service receives it only when you press Generate.',
      brandTitle: 'Brand text',
      brandLabel: 'Paste your brand story, product notes and facts',
      brandFile: 'Or load a .txt or .md file',
      brandSaved: 'Brand text stored in this browser.',
      brandEmpty: 'No brand text stored. The draft will use the brief only.',
      brandTooLong: 'That text is too long and was cut to the limit.',
      assetsTitle: 'Logo and photos',
      logoLabel: 'Logo (PNG, JPEG or WebP)',
      photosLabel: 'Product photos (up to 6)',
      assetsSaved: 'Stored in this browser: ',
      storeFailed: 'This browser could not save your brand profile, so nothing new was saved. Your previous saved version is unchanged.',
      assetsNone: 'No logo or photos stored.',
      assetsTooBig: 'A file was too large and was not kept.',
      productsTitle: 'Products',
      productName: 'Product name',
      productContents: 'What is in or on it — one line each',
      productHero: 'The star item (optional)',
      productSecondary: 'Supporting items, one per line (optional)',
      productAccent: 'Small accent items, one per line (optional)',
      suggestComposition: 'Try another composition',
      suggestLight: 'Change the light',
      suggestMood: 'Try another mood',
      productAdd: 'Add a product',
      audienceTitle: 'Audience',
      audienceName: 'Segment name',
      audienceCares: 'What they care about',
      audiencePain: 'Their pain or fear',
      audienceAdd: 'Add a segment',
      positionTitle: 'Your one word',
      positionHint: 'Optional. Every field can stay empty. Posters never claim to be first or best unless a fact below says so.',
      positionWord: 'The one word or short phrase you want customers to remember',
      positionCategory: 'What customers call your kind of business',
      positionLadder: 'Where you stand among the alternatives you name (leave empty if not yet)',
      positionProof: 'Facts that back your word, one line each',
      positionRejected: 'Three or four things your business is not, or ideas you will not claim, separated by commas (for example: not cheap, not corporate)',
      positionCompared: 'What customers compare you with (a kind of business, not a name)',
      positionAlternatives: 'Three to five alternatives customers name, separated by commas',
      availabilityTitle: 'How people find and buy from you',
      availabilityHint: 'Optional. Posters can carry one line so people can find you and buy.',
      availabilityAddress: 'Address',
      availabilityHours: 'Opening hours',
      availabilityOrder: 'How to order (a link, a phone number or a message account)',
      distinctiveTitle: 'What people already know you by',
      distinctivePhrase: 'A phrase that is yours',
      distinctiveMarks: 'A mascot, sign or other mark, separated by commas',
      coloursTitle: 'Brand colours',
      coloursHint: 'Up to three: one main colour plus tints and one accent.',
      colourAdd: 'Add a colour',
      brandNameLabel: 'Brand name (printed on the poster)',
      industryLabel: 'Industry',
      localeLabel: 'Locale',
      industryValues: {
        general: 'General',
        food: 'Food and beverage',
        lodging: 'Lodging',
        retail: 'Retail',
        construction: 'Construction',
        manufacturing: 'Manufacturing',
        'interior-design': 'Interior design',
        'professional-services': 'Professional services',
      },
      joinLinkTitle: 'Join link',
      joinLinkHint: 'The web address a QR poster sends customers to — a LINE official account, an Instagram page or a group link. Starts with http:// or https://.',
      joinLinkLabel: 'Join link (http:// or https://)',
      photoLinkLabel: 'Which product this photo shows',
      photoNoProduct: 'not linked',
      photoRoleLabel: 'How the photo is used',
      photoRoleProduct: 'product photo',
      photoRoleStyle: 'style reference',
      remove: 'Remove',
      photoDescription: 'What the photo shows',
      guideTitle: 'Setup guide',
      guideProgress: '{d} of {n} done',
      guideDone: 'done',
      guideTodo: 'to do',
      guideNextTitle: 'Next step: {t}',
      guideNextPhoto: 'Next step: add a photo of {p}',
      guideNextPhotoWhy: 'Your recent briefs name {p} and it has no photo yet. Add a photo and choose {p} as the product it shows.',
      guideAllDone: 'Everything on the list is done. Add more products, photos or customers any day.',
      guideLater: 'Good to gather later (not counted): ',
      gateYes: 'Yes',
      gateNo: 'No',
      gateNotAnswered: 'Not answered',
      guideNoteNeeded: 'None of this is required. Every poster works without it; the more you add, the closer the poster gets to your real brand.',
      welcomeTitle: 'Welcome',
      welcomeText: 'You can make your first poster right now. To make the posters look like your brand, start with three things:',
      welcomeOpen: 'Open the setup guide',
      welcomeDismiss: 'Not now',
      knowTitle: 'What we know about your brand',
      knowEmpty: 'Nothing saved yet. Add a product, a photo or a colour any day; every job works without them.',
      knowVersion: 'Brand profile version {v}, saved {d}',
      knowStory: 'Story',
      knowStoryValue: '{n} characters',
      knowProducts: 'Products',
      knowAudience: 'Audience',
      knowPosition: 'Your one word',
      knowPositionCategory: 'Your kind of business',
      knowPositionLadder: 'Where you stand',
      knowPositionProof: 'Facts that back your word',
      knowPositionRejected: 'Ideas you will not claim',
      knowPositionCompared: 'What customers compare you with',
      knowPositionAlternatives: 'Alternatives customers name',
      knowAvailability: 'How people find and buy',
      knowDistinctive: 'What people know you by',
      knowColours: 'Colours',
      knowBrandName: 'Brand name',
      knowJoinLink: 'Join link',
      knowLogo: 'Logo',
      knowPhotos: 'Photos',
      knowNone: 'none yet',
      knowYes: 'saved',
      knowPhotoTag: 'for {p}',
      knowPhotoUnlinked: 'no product linked',
      knowNoDescription: 'no description',
      knowHistory: 'Version history',
      knowChangeStart: 'first save',
      knowChangeNone: 'no count change',
      knowField: { story: 'story', industry: 'industry', locale: 'locale', products: 'products', audience: 'segments', position: 'one-word details', colours: 'colours', logo: 'logo', photos: 'photos', name: 'brand name', join_link: 'join link' },
      exportProfile: 'Export profile',
      importProfile: 'Import profile',
      importDone: 'Profile imported.',
      importBad: 'That file is not a brand profile JSON.',
      keysTitle: 'API keys',
      keysState: 'Keys stored in this browser: ',
      keysNone: 'none',
      briefLabel: 'Brief',
      providerLabel: 'Model',
      submit: 'Generate',
      copy: 'Copy',
      copied: 'Copied to clipboard.',
      copyFailed: 'Copy failed. Select the text and copy it manually.',
      commentLabel: 'Revision comment',
      basedOn: 'based on',
      reviseThis: 'Revise this version',
      assumptionsPurpose: 'Purpose',
      assumptionsAudience: 'Audience',
      assumptionsPlatform: 'Platform',
      youSaid: 'you said',
      assumed: 'assumed',
      purposeValues: { conversion: 'to bring buyers', social: 'a social post', brand: 'the brand spirit' },
      optionValues: { 'in-store print': 'printed material', 'Google Business Profile': 'a Google business page' },
      questionsIntro: 'A few questions — answer by number or free text in the comment box:',
      revise: 'Revise',
      revising: 'Revising the draft…',
      approve: 'Approve this version',
      approvedTag: 'approved',
      finalTitle: 'Final copy',
      downloadMd: 'Download .md',
      textModeLabel: 'Text',
      textModeCompose: 'By code',
      textModeModel: 'By the model',
      generateImage: 'Generate poster',
      drawing: 'Drawing the poster…',
      posterTitle: 'Poster',
      posterGaps: 'Good to know (the poster is still made): ',
      noteNoLogo: 'no logo added yet',
      noteNoName: 'no brand name added yet',
      noteNoJoin: 'no join link added yet',
      noteNoPhotos: 'no product photos added yet',
      noteNoProduct: 'only style photos were added, so the product itself was not shown to the picture maker',
      noteTooMany: '{zone}: only some fit this template, the rest were left out',
      noteTooLong: '{zone}: shortened to fit',
      noteCut: '{zone}: trimmed to fit',
      zoneHeadline: 'Headline',
      zoneSub: 'Subheading',
      zonePoints: 'Selling points',
      zoneBody: 'Body text',
      zoneCta: 'Call to action',
      zoneShopName: 'Brand name',
      zoneOther: 'Text',
      posterNotKept: 'This poster version could not be kept in this browser. It will be gone after you reload.',
      posterCheck: 'May not match: ',
      checkExtra: 'extra',
      checkMissing: 'missing',
      checkCount: 'count',
      downloadPng: 'Download PNG',
      adopt: 'Adopt this version',
      adoptedTag: 'adopted',
      reviseTextTitle: 'Text and layout',
      reviseTextHint: 'Edit the copy to recompose with no model call. A new template or format draws a new picture.',
      templateTitle: 'Template',
      templateLabel: 'Template',
      purposeLabel: 'Purpose',
      categoryLabel: 'Category',
      allOption: 'All',
      purpose_conversion: 'Conversion',
      purpose_social: 'Social',
      purpose_brand: 'Brand',
      purpose_recruitment: 'Recruitment',
      purpose_notice: 'Notice',
      purpose_campaign: 'Campaign',
      revisePictureTitle: 'Picture',
      revisePictureHint: 'Describe what to change in the picture — the model redraws it, the copy stays.',
      recompose: 'Recompose',
      recomposing: 'Recomposing the poster…',
      revisePicture: 'Revise picture',
      formatLabel: 'Format',
      eHeadline: 'Headline',
      eSub: 'Sub',
      ePoints: 'Selling points (one per line, 3–6)',
      eBody: 'Body',
      eCta: 'Call to action',
      modelTextHint: "The model drew this version's text — a copy change needs a picture revision.",
      needApprove: 'Approve a copy version first.',
      needComment: 'Write what to change first.',
      needKey: 'Add the API key for the chosen model in Settings first.',
      queued: 'Job queued…',
      running: 'Writing the draft…',
      stepWriting: 'Writing the draft…',
      stepChecking: 'Checking the draft against your brief…',
      stepImproving: 'Improving the draft…',
      stepTranslating: 'Putting the notes into your language…',
      errNetwork: 'Cannot reach the service. Check your connection.',
      errInvalidRequest: 'The request was not valid. Shorten the brief or the brand text and try again.',
      errMissingKey: 'Add the API key for the chosen model in Settings first.',
      errKeyRejected: 'The provider rejected that API key. Check it in Settings.',
      errQuota: 'The provider says this key is out of quota. Try again later or use another key.',
      errTimeout: 'The provider request timed out. Please try again.',
      errUpstream: 'The provider rejected the request. Check the model setting or try again.',
      errModel: 'The configured model was not found at the provider.',
      errBadOutput: 'The model returned a draft the service could not read. Please try again.',
      errInvented: 'The draft kept facts that are not in your brief or brand text. Add the facts you want to use and try again.',
      errTooMany: 'Two drafts are already running. Wait for one to finish.',
      errUnauthorized: 'Your sign-in expired. Reload the page and sign in again.',
      errNotInvited: 'This account is not invited yet.',
      errNotFound: 'That job is gone (the service may have restarted). Please generate again.',
      errUnapproved: 'Approve a copy version first, then generate the poster.',
      errCompose: 'The poster could not be composed. Please try again.',
      errQr: 'The join-link QR code could not be read back from the poster. Use a shorter link and try again.',
      errInternal: 'Something went wrong on the service. Please try again.',
    },
    zh: {
      title: '海報文案',
      tagline: '描述你需要的海報。依據你的企劃與品牌文字，產出完整文案草稿。',
      settings: '設定',
      close: '關閉',
      save: '儲存',
      clear: '全部清除',
      signIn: '使用 Google 登入',
      signOut: '登出',
      gateSignIn: '請先登入才能使用海報工具。',
      gateNotInvited: '這個帳號尚未受邀。請請 AgentFleet 加入你的 e-mail。',
      gateUnavailable: '無法連線到服務，請重新整理頁面。',
      storeHint: '這裡的內容只保存在這個瀏覽器（瀏覽器儲存空間）。只有按下產生時才會傳給服務。',
      brandTitle: '品牌文字',
      brandLabel: '貼上品牌故事、產品說明與事實資料',
      brandFile: '或載入 .txt、.md 檔案',
      brandSaved: '品牌文字已儲存在此瀏覽器。',
      brandEmpty: '尚未儲存品牌文字，草稿只會依據企劃內容。',
      brandTooLong: '文字太長，已截到上限。',
      assetsTitle: 'Logo 與照片',
      logoLabel: 'Logo（PNG、JPEG 或 WebP）',
      photosLabel: '產品照片（至多 6 張）',
      assetsSaved: '已儲存在此瀏覽器：',
      storeFailed: '此瀏覽器無法儲存品牌設定，這次的內容沒有存下。先前已儲存的版本不受影響。',
      assetsNone: '尚未儲存 Logo 或照片。',
      assetsTooBig: '有檔案太大，未保存。',
      productsTitle: '產品',
      productName: '產品名稱',
      productContents: '內容物或配料，每行一項',
      productHero: '主角項目（可留白）',
      productSecondary: '配角項目，每行一項（可留白）',
      productAccent: '點綴小物，每行一項（可留白）',
      suggestComposition: '換個構圖',
      suggestLight: '換個光線',
      suggestMood: '換個氣氛',
      productAdd: '新增產品',
      audienceTitle: '客群',
      audienceName: '客群名稱',
      audienceCares: '他們在意什麼',
      audiencePain: '他們的痛點或擔憂',
      audienceAdd: '新增客群',
      positionTitle: '你的那個詞',
      positionHint: '選填，每一欄都可以留空。除非下方有事實支持，海報不會說你是第一或最好。',
      positionWord: '你想讓客人記住的一個詞或一句短語',
      positionCategory: '客人怎麼稱呼你這一類的品牌或生意',
      positionLadder: '你在你所列的同類之中的位置（還沒有就留空）',
      positionProof: '支持這個詞的事實，每行一項',
      positionRejected: '你的品牌或生意「不是」什麼，或你不想主打的說法，寫三、四項，用逗號分隔（例如：不是便宜、不是大企業）',
      positionCompared: '客人拿你和什麼比較（寫一類品牌或生意，不用寫名稱）',
      positionAlternatives: '客人會提到的三到五個替代選擇，用逗號分隔',
      availabilityTitle: '客人怎麼找到你、怎麼買',
      availabilityHint: '選填。海報可以放一句，讓客人找得到你、買得到。',
      availabilityAddress: '地址',
      availabilityHours: '營業時間',
      availabilityOrder: '怎麼訂購（連結、電話或訊息帳號）',
      distinctiveTitle: '客人已經認得你的東西',
      distinctivePhrase: '屬於你的一句話',
      distinctiveMarks: '吉祥物、招牌或其他記號，用逗號分隔',
      coloursTitle: '品牌色',
      coloursHint: '至多三色：一個主色加淺色與一個強調色。',
      colourAdd: '新增顏色',
      brandNameLabel: '品牌名稱（會印在海報上）',
      industryLabel: '產業別',
      localeLabel: '地區語言',
      industryValues: {
        general: '一般',
        food: '餐飲',
        lodging: '住宿',
        retail: '零售',
        construction: '營造工程',
        manufacturing: '製造',
        'interior-design': '室內設計',
        'professional-services': '專業服務',
      },
      joinLinkTitle: '加入連結',
      joinLinkHint: '掃碼海報要帶客人去的網址——LINE 官方帳號、Instagram 專頁或群組連結，以 http:// 或 https:// 開頭。',
      joinLinkLabel: '加入連結（http:// 或 https://）',
      photoLinkLabel: '這張照片是哪個產品',
      photoNoProduct: '未連結',
      photoRoleLabel: '這張照片的用途',
      photoRoleProduct: '產品照片',
      photoRoleStyle: '風格參考',
      remove: '移除',
      photoDescription: '照片內容說明',
      guideTitle: '設定指南',
      guideProgress: '已完成 {d} / {n} 項',
      guideDone: '完成',
      guideTodo: '待完成',
      guideNextTitle: '下一步：{t}',
      guideNextPhoto: '下一步：新增 {p} 的照片',
      guideNextPhotoWhy: '你最近的企劃提到 {p}，但還沒有它的照片。請加入照片，並選擇 {p} 作為照片中的產品。',
      guideAllDone: '清單上的項目都完成了。任何一天都能再加產品、照片或客人。',
      guideLater: '之後可以準備（不列入進度）：',
      gateYes: '是',
      gateNo: '不是',
      gateNotAnswered: '還沒回答',
      guideNoteNeeded: '這些都不是必填。沒有也能做海報；加得越多，海報越貼近你真正的品牌。',
      welcomeTitle: '歡迎',
      welcomeText: '你現在就能做第一張海報。想讓海報更像你的品牌，先從這三件事開始：',
      welcomeOpen: '打開設定指南',
      welcomeDismiss: '現在不用',
      knowTitle: '我們對你的品牌的了解',
      knowEmpty: '還沒有儲存內容。任何一天都能加產品、照片或顏色；沒有這些也能產生。',
      knowVersion: '品牌檔第 {v} 版，儲存於 {d}',
      knowStory: '品牌故事',
      knowStoryValue: '{n} 字',
      knowProducts: '產品',
      knowAudience: '客群',
      knowPosition: '你的那個詞',
      knowPositionCategory: '你這一類的品牌或生意',
      knowPositionLadder: '你所在的位置',
      knowPositionProof: '支持這個詞的事實',
      knowPositionRejected: '你不想主打的說法',
      knowPositionCompared: '客人拿你比較的對象',
      knowPositionAlternatives: '客人提到的替代選擇',
      knowAvailability: '怎麼找到你、怎麼買',
      knowDistinctive: '客人認得你的東西',
      knowColours: '品牌色',
      knowBrandName: '品牌名稱',
      knowJoinLink: '加入連結',
      knowLogo: '標誌',
      knowPhotos: '照片',
      knowNone: '尚無',
      knowYes: '已儲存',
      knowPhotoTag: '產品：{p}',
      knowPhotoUnlinked: '未連結產品',
      knowNoDescription: '沒有說明',
      knowHistory: '版本紀錄',
      knowChangeStart: '第一次儲存',
      knowChangeNone: '數量沒有變化',
      knowField: { story: '故事', industry: '產業', locale: '語言', products: '產品', audience: '客群', position: '那個詞的內容', colours: '顏色', logo: '標誌', photos: '照片', name: '品牌名稱', join_link: '加入連結' },
      exportProfile: '匯出品牌檔',
      importProfile: '匯入品牌檔',
      importDone: '品牌檔已匯入。',
      importBad: '這個檔案不是品牌檔 JSON。',
      keysTitle: 'API 金鑰',
      keysState: '已儲存在此瀏覽器的金鑰：',
      keysNone: '無',
      briefLabel: '企劃內容',
      providerLabel: '模型',
      submit: '產生文案',
      copy: '複製',
      copied: '已複製到剪貼簿。',
      copyFailed: '複製失敗，請選取文字後手動複製。',
      commentLabel: '修改意見',
      basedOn: '基於',
      reviseThis: '修改此版本',
      assumptionsPurpose: '用途',
      assumptionsAudience: '對象',
      assumptionsPlatform: '平台',
      youSaid: '你提供的',
      assumed: '推測',
      purposeValues: { conversion: '導購', social: '社群貼文', brand: '品牌精神' },
      optionValues: { 'in-store print': '實體印刷品', 'Google Business Profile': 'Google 品牌頁面' },
      questionsIntro: '幾個問題——可在修改意見中用編號或自由文字回答：',
      revise: '修改',
      revising: '正在修改草稿……',
      approve: '定稿此版本',
      approvedTag: '已定稿',
      finalTitle: '定稿文案',
      downloadMd: '下載 .md',
      textModeLabel: '文字',
      textModeCompose: '程式排版',
      textModeModel: '模型繪字',
      generateImage: '生圖',
      drawing: '海報產生中……',
      posterTitle: '海報',
      posterGaps: '提醒（海報仍會產生）：',
      noteNoLogo: '尚未加入標誌',
      noteNoName: '尚未填品牌名稱',
      noteNoJoin: '尚未填入加入連結',
      noteNoPhotos: '尚未加入產品照片',
      noteNoProduct: '只加入了風格參考照片，圖片中的產品並未依照實物呈現',
      noteTooMany: '{zone}：此版型放不下全部，多的已略過',
      noteTooLong: '{zone}：已縮短以符合版型',
      noteCut: '{zone}：已裁短以符合版型',
      zoneHeadline: '標題',
      zoneSub: '副標',
      zonePoints: '賣點',
      zoneBody: '內文',
      zoneCta: '行動呼籲',
      zoneShopName: '品牌名稱',
      zoneOther: '文字',
      posterNotKept: '這個海報版本無法保存在此瀏覽器，重新整理後會消失。',
      posterCheck: '可能與產品不符：',
      checkExtra: '多出',
      checkMissing: '缺少',
      checkCount: '數量',
      downloadPng: '下載 PNG',
      adopt: '採用此版本',
      adoptedTag: '已採用',
      reviseTextTitle: '文字與版面',
      reviseTextHint: '修改文案會重新排版，不呼叫模型。換範本或版型會重繪圖片。',
      templateTitle: '範本',
      templateLabel: '範本',
      purposeLabel: '用途',
      categoryLabel: '類別',
      allOption: '全部',
      purpose_conversion: '促單',
      purpose_social: '社群',
      purpose_brand: '品牌',
      purpose_recruitment: '徵才',
      purpose_notice: '公告',
      purpose_campaign: '活動檔期',
      revisePictureTitle: '圖片',
      revisePictureHint: '描述畫面要改的內容 — 模型會重繪圖片，文案不變。',
      recompose: '重新排版',
      recomposing: '正在重新排版……',
      revisePicture: '修改圖片',
      formatLabel: '版型',
      eHeadline: '主標題',
      eSub: '副標題',
      ePoints: '賣點（每行一項，3–6 項）',
      eBody: '內文',
      eCta: '行動呼籲',
      modelTextHint: '此版本的文字由模型繪製 — 修改文案請用「修改圖片」。',
      needApprove: '請先定稿一份文案。',
      needComment: '請先寫下要修改的內容。',
      needKey: '請先在設定中輸入所選模型的 API 金鑰。',
      queued: '工作已排入佇列……',
      running: '撰寫草稿中……',
      stepWriting: '正在撰寫草稿……',
      stepChecking: '正在對照你的企劃檢查草稿……',
      stepImproving: '正在改進草稿……',
      stepTranslating: '正在整理提醒與說明……',
      errNetwork: '無法連線到服務，請檢查網路連線。',
      errInvalidRequest: '請求格式有誤，請縮短企劃或品牌文字後再試。',
      errMissingKey: '請先在設定中輸入所選模型的 API 金鑰。',
      errKeyRejected: '供應商拒絕了這組 API 金鑰，請到設定中確認。',
      errQuota: '供應商表示這組金鑰配額已用盡，請稍後再試或改用其他金鑰。',
      errTimeout: '供應商請求逾時，請再試一次。',
      errUpstream: '供應商拒絕了請求，請確認模型設定或再試一次。',
      errModel: '供應商找不到設定的模型。',
      errBadOutput: '模型回傳了服務無法解讀的草稿，請再試一次。',
      errInvented: '草稿含有企劃與品牌文字中沒有的事實。請補上想用的事實後再試。',
      errTooMany: '已有兩份草稿在產生中，請等其中一份完成。',
      errUnauthorized: '登入已逾期，請重新整理頁面並再次登入。',
      errNotInvited: '這個帳號尚未受邀。',
      errNotFound: '該工作已不存在（服務可能重新啟動），請重新產生。',
      errUnapproved: '請先定稿一份文案，再生圖。',
      errCompose: '海報合成失敗，請再試一次。',
      errQr: '海報上的加入連結 QR 碼讀不回來，請改用較短的連結再試一次。',
      errInternal: '服務發生錯誤，請再試一次。',
    },
  };

  const ERROR_KEYS = {
    invalid_request: 'errInvalidRequest',
    missing_key: 'errMissingKey',
    key_rejected: 'errKeyRejected',
    quota_exceeded: 'errQuota',
    upstream_timeout: 'errTimeout',
    upstream_rejected: 'errUpstream',
    model_not_found: 'errModel',
    bad_model_output: 'errBadOutput',
    invented_fact: 'errInvented',
    too_many_jobs: 'errTooMany',
    unauthorized: 'errUnauthorized',
    not_invited: 'errNotInvited',
    not_found: 'errNotFound',
    unapproved_copy: 'errUnapproved',
    compose_failed: 'errCompose',
    qr_unreadable: 'errQr',
    internal_error: 'errInternal',
  };

  const lang = /^zh/i.test(navigator.language || '') ? 'zh' : 'en';
  document.documentElement.lang = lang === 'zh' ? 'zh-Hant' : 'en';
  const t = (key) => STRINGS[lang][key] ?? STRINGS.en[key] ?? key;
  const $ = (id) => document.getElementById(id);
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);

  const PROVIDER_IDS = ['gemini', 'openai', 'xai'];
  const LS_BRAND = 'poster.brandText';
  const LS_PROVIDER = 'poster.provider';
  const LS_BRIEF = 'poster.brief';
  const LS_VERSIONS = 'poster.versions';
  const LS_APPROVED = 'poster.approved';
  const LS_ASSUMPTIONS = 'poster.assumptions';
  const LS_QUESTIONS = 'poster.questions';
  const LS_REMINDERS = 'poster.reminders';
  const LS_LOGO = 'poster.logo';
  const LS_PHOTOS = 'poster.photos';
  const LS_TEXT_MODE = 'poster.textMode';
  const LS_FORMAT = 'poster.format';
  const LS_TEMPLATE = 'poster.template';
  const LS_IVERSIONS = 'poster.imageVersions';
  const LS_ADOPTED = 'poster.adopted';
  const LS_PRODUCTS = 'poster.products';
  const LS_AUDIENCE = 'poster.audience';
  const LS_POSITION = 'poster.position';
  const LS_COLOURS = 'poster.colours';
  const LS_BRAND_NAME = 'poster.brandName';
  const LS_INDUSTRY = 'poster.industry';
  const LS_LOCALE = 'poster.locale';
  const LS_JOIN_LINK = 'poster.joinLink';
  const LS_BRAND_STORE = 'poster.brandVersions';
  const LS_JOB_LOG = 'poster.jobLog';
  const LS_WELCOME_DISMISSED = 'poster.welcomeDismissed';
  const lsKey = (id) => `poster.key.${id}`;
  const POLL_MS = 1500;

  const stageBox = $('stage');
  const gate = $('gate');
  const workspace = $('workspace');
  const statusBox = $('status');
  const resultBox = $('result');
  const finalBox = $('final');
  const form = $('job-form');
  const reviseForm = $('revise-form');
  const briefInput = $('brief-input');
  const commentInput = $('comment-input');
  const providerSelect = $('provider-select');
  const submitBtn = $('submit-btn');
  const reviseBtn = $('revise-btn');
  const drawer = $('settings-drawer');
  const backdrop = $('drawer-backdrop');
  const brandInput = $('brand-input');
  const industrySelect = $('industry-select');
  const localeSelect = $('locale-select');
  const brandState = $('brand-state');
  const keysState = $('keys-state');
  const settingsBtn = $('settings-btn');
  const posterBox = $('poster');
  const posterImg = $('poster-img');
  const posterGaps = $('poster-gaps');
  const posterCheck = $('poster-check');
  const textModeSelect = $('text-mode-select');
  const formatSelect = $('format-select');
  const eFormat = $('e-format');
  const imageBtn = $('image-btn');
  const adoptBtn = $('adopt-btn');
  const recomposeBtn = $('recompose-btn');
  const pictureReviseBtn = $('picture-revise-btn');
  const picComment = $('pic-comment');
  let posterUrl = '';
  let imageVersions = []; // [{png, picture, width, height, gaps, copy, approved_hash, format, layout, text_mode, comment, parent}]
  let iselected = -1;
  let adopted = -1;

  const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  // The layout follows the stage (data-stage on <main>): sections that
  // stay visible glide to their new place (FLIP), sections that appear
  // enter through the CSS animation. Reduced-motion users get the jump.
  function setStage(name) {
    if (stageBox.dataset.stage === name) return;
    if (reducedMotion()) {
      stageBox.dataset.stage = name;
      return;
    }
    const before = new Map(
      [...workspace.children]
        .filter((el) => !el.hidden)
        .map((el) => [el, el.getBoundingClientRect().top]),
    );
    stageBox.dataset.stage = name;
    for (const [el, top] of before) {
      if (el.hidden) continue;
      const dy = top - el.getBoundingClientRect().top;
      if (Math.abs(dy) < 1) continue;
      el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }], {
        duration: 320,
        easing: 'ease-out',
      });
    }
  }

  let config = { providers: [], limits: { max_brand_text_chars: 50000, max_comment_chars: 1000 } };
  let versions = []; // [{draft, angle, feeling, comment, from}] — comment and the 1-based parent version, null for a fresh draft
  let assumptions = null; // {purpose, audience, platform: {value, given}}
  let questions = []; // [{n, text}]
  let reminders = null; // {title, items} — the notes of the draft
  let noteFacts = null; // {proof_supplied, date_named} — echoed on a revision so the notes stay current
  let adjustTitle = ''; // the title of each version's adjust block
  // The card fields in the order the output template gives them (the service
  // sends it); this is only the order of a session saved before it was sent.
  const DEFAULT_FIELD_ORDER = ['headline', 'sub', 'body', 'note', 'cta', 'feeling', 'selling_points'];
  let fieldOrder = DEFAULT_FIELD_ORDER;
  // The reply-rule lines the service wrote: the assumptions line after a draft
  // or a revision, and the scope line after a revision.
  let replyLines = { assumptions: '', scope: '', reply: '' };
  let selected = -1;
  let approved = -1;
  let busy = false;

  function showStatus(text, { error = false } = {}) {
    statusBox.hidden = false;
    statusBox.classList.toggle('error', error);
    statusBox.textContent = text;
  }
  function hideStatus() {
    statusBox.hidden = true;
    statusBox.classList.remove('error');
    statusBox.textContent = '';
  }
  const codeMessage = (code) => t(ERROR_KEYS[code] ?? 'errInternal');

  // Settings ---------------------------------------------------------
  const brandText = () => localStorage.getItem(LS_BRAND) || '';
  const keyFor = (id) => localStorage.getItem(lsKey(id)) || '';

  // The logo and the product photos live in this browser as data URLs and
  // ride the image job body; the service holds no storage. localStorage has
  // a small quota: persist what fits, keep the rest in memory this session.
  const IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/webp'];
  const dataUrlToAsset = (dataUrl) => {
    const m = /^data:(image\/[a-z0-9.+-]+);base64,(.*)$/i.exec(dataUrl || '');
    if (!m || !IMAGE_MIMES.includes(m[1].toLowerCase())) return null;
    return { mime_type: m[1].toLowerCase(), data: m[2] };
  };
  const assetToDataUrl = (a) => `data:${a.mime_type};base64,${a.data}`;
  const loadJson = (key, fallback) => {
    try {
      return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback;
    } catch {
      return fallback;
    }
  };
  const isAsset = (a) => a && IMAGE_MIMES.includes(a.mime_type) && typeof a.data === 'string';
  // The saved brand profile history (issue 160) holds each image's bytes once;
  // the working logo and photos below point into it, so a photo kept across
  // versions costs the browser quota one copy.
  const BV = globalThis.BrandVersions;
  // Photo bytes and the profile history live in IndexedDB, which holds far
  // more than the localStorage quota (about 5 MB). One record holds the
  // history store and the working logo and photo references, so a save is
  // all-or-nothing: when it fails the previous saved version stays whole.
  // localStorage keeps only small settings.
  const IDB_NAME = 'poster-brand';
  const IDB_STORE = 'kv';
  const IDB_KEY = 'profile';
  const idbOpen = () => new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new Error('indexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(IDB_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('indexedDB blocked'));
  });
  // Runs work(objectStore) in one transaction; resolves with the request
  // result it returns once the transaction has committed.
  const idbTx = (db, mode, work) => new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, mode);
    const req = work(tx.objectStore(IDB_STORE));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
  });
  let idb = null;
  let savedRecord;
  try {
    idb = await idbOpen();
    savedRecord = await idbTx(idb, 'readonly', (os) => os.get(IDB_KEY));
  } catch {
    idb = null;
  }
  const fromIdb = savedRecord !== null && typeof savedRecord === 'object';
  let brandStore = BV.parseStore(fromIdb ? savedRecord.store : loadJson(LS_BRAND_STORE, null));
  let jobLog = (loadJson(LS_JOB_LOG, []) || []).filter((e) => e && typeof e.brief === 'string');
  // A stored asset is a reference into the history store; a full asset from
  // before the history existed is accepted and moved into IndexedDB below.
  const hydrateAsset = (e) => {
    if (!e || typeof e !== 'object') return null;
    if (isAsset(e)) {
      return { ...e };
    }
    const a = brandStore.assets[e.asset];
    return a && isAsset(a) ? { mime_type: a.mime_type, data: a.data } : null;
  };
  const hydratePhoto = (e) => {
    const base = hydrateAsset(e);
    if (!base) return null;
    if (typeof e.product === 'string' && e.product.trim() !== '') base.product = e.product.trim().slice(0, 120);
    if (typeof e.description === 'string' && e.description.trim() !== '') base.description = e.description.trim().slice(0, 300);
    if (e.role === 'style') base.role = 'style';
    return base;
  };
  let logo = hydrateAsset(fromIdb ? savedRecord.logo : loadJson(LS_LOGO, null));
  let photos = ((fromIdb ? savedRecord.photos : loadJson(LS_PHOTOS, [])) || []).map(hydratePhoto).filter(Boolean).slice(0, 6);
  // The structured brand profile: the member's tenant data the engines read
  // later — products with contents, audience segments, colour codes — kept
  // browser-side like the assets and sent inside brand_profile on each job.
  const limitsOf = () => config?.limits ?? {};
  const maxProducts = () => limitsOf().max_products ?? 20;
  const maxProductContents = () => limitsOf().max_product_contents ?? 20;
  const maxAudience = () => limitsOf().max_audience_segments ?? 10;
  const maxColours = () => limitsOf().max_colours ?? 3;
  const isColour = (c) => typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c);
  const cleanProducts = (raw) => (Array.isArray(raw) ? raw : [])
    .filter((p) => p && typeof p.name === 'string' && p.name.trim() !== '')
    .map((p) => ({
      name: p.name.trim().slice(0, 120),
      contents: (Array.isArray(p.contents) ? p.contents : [])
        .filter((c) => typeof c === 'string' && c.trim() !== '')
        .map((c) => c.trim().slice(0, 200))
        .slice(0, maxProductContents()),
      ...(p.hierarchy && typeof p.hierarchy === 'object'
        ? {
            hierarchy: {
              ...(typeof p.hierarchy.hero === 'string' && p.hierarchy.hero.trim() !== '' ? { hero: p.hierarchy.hero.trim().slice(0, 120) } : {}),
              ...(Array.isArray(p.hierarchy.secondary)
                ? { secondary: p.hierarchy.secondary.filter((x) => typeof x === 'string' && x.trim() !== '').map((x) => x.trim().slice(0, 120)).slice(0, 8) }
                : {}),
              ...(Array.isArray(p.hierarchy.accent)
                ? { accent: p.hierarchy.accent.filter((x) => typeof x === 'string' && x.trim() !== '').map((x) => x.trim().slice(0, 120)).slice(0, 8) }
                : {}),
            },
          }
        : {}),
    }))
    .slice(0, maxProducts());
  const cleanAudience = (raw) => (Array.isArray(raw) ? raw : [])
    .filter((a) => a && typeof a.name === 'string' && a.name.trim() !== '')
    .map((a) => ({
      name: a.name.trim().slice(0, 120),
      ...(typeof a.cares === 'string' && a.cares.trim() !== '' ? { cares: a.cares.trim().slice(0, 300) } : {}),
      ...(typeof a.pain === 'string' && a.pain.trim() !== '' ? { pain: a.pain.trim().slice(0, 300) } : {}),
    }))
    .slice(0, maxAudience());
  // The position block (CP-23): one word, the customers' name for the kind of
  // business, the member's place among alternatives, proof lines and ideas to
  // leave out. Every field is optional; an empty block is dropped.
  const cleanText = (v, max) => (typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, max) : undefined);
  const cleanList = (raw, size, limit) => (Array.isArray(raw) ? raw : [])
    .map((x) => cleanText(x, size))
    .filter((x) => x !== undefined)
    .slice(0, limit);
  const cleanFields = (raw, keys, max) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const out = {};
    for (const k of keys) if (cleanText(raw[k], max)) out[k] = cleanText(raw[k], max);
    return out;
  };
  const cleanPosition = (raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const out = {
      ...(cleanText(raw.category, 120) ? { category: cleanText(raw.category, 120) } : {}),
      ...(cleanText(raw.compared, 120) ? { compared: cleanText(raw.compared, 120) } : {}),
      ...(cleanText(raw.ladder, 200) ? { ladder: cleanText(raw.ladder, 200) } : {}),
      ...(cleanText(raw.word, 60) ? { word: cleanText(raw.word, 60) } : {}),
      ...(raw.wanted === 'yes' || raw.wanted === 'no' ? { wanted: raw.wanted } : {}),
      ...(raw.delivered === 'yes' || raw.delivered === 'no' ? { delivered: raw.delivered } : {}),
    };
    const proof = cleanList(raw.proof, 200, 6);
    if (proof.length) out.proof = proof;
    const rejected = cleanList(raw.rejected, 60, 10);
    if (rejected.length) out.rejected = rejected;
    const alternatives = cleanList(raw.alternatives, 60, 5);
    if (alternatives.length) out.alternatives = alternatives;
    const availability = cleanFields(raw.availability, ['address', 'hours', 'order'], 200);
    if (availability && Object.keys(availability).length) out.availability = availability;
    const distinctive = cleanFields(raw.distinctive, ['phrase'], 60) ?? {};
    const marks = cleanList(raw.distinctive?.marks, 60, 4);
    if (marks.length) distinctive.marks = marks;
    if (Object.keys(distinctive).length) out.distinctive = distinctive;
    return Object.keys(out).length ? out : undefined;
  };
  const cleanColours = (raw) => (Array.isArray(raw) ? raw : []).filter(isColour).slice(0, maxColours());
  let products = cleanProducts(loadJson(LS_PRODUCTS, []));
  let audience = cleanAudience(loadJson(LS_AUDIENCE, []));
  let colours = cleanColours(loadJson(LS_COLOURS, []));
  let position = cleanPosition(loadJson(LS_POSITION, null));
  let brandName = cleanText(localStorage.getItem(LS_BRAND_NAME) ?? '', 120) ?? '';
  let joinLink = cleanText(localStorage.getItem(LS_JOIN_LINK) ?? '', 200) ?? '';
  const latestProfile = brandStore.versions.length ? brandStore.versions[brandStore.versions.length - 1].profile : {};
  const storedText = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);
  let industry = storedText(localStorage.getItem(LS_INDUSTRY)) ?? storedText(latestProfile.industry) ?? 'general';
  let locale = storedText(localStorage.getItem(LS_LOCALE)) ?? storedText(latestProfile.locale) ?? BV.defaultLocale();
  const persistProfile = () => {
    try {
      localStorage.setItem(LS_PRODUCTS, JSON.stringify(products));
      localStorage.setItem(LS_AUDIENCE, JSON.stringify(audience));
      localStorage.setItem(LS_COLOURS, JSON.stringify(colours));
      localStorage.setItem(LS_INDUSTRY, industry);
      localStorage.setItem(LS_LOCALE, locale);
      if (position === undefined) localStorage.removeItem(LS_POSITION);
      else localStorage.setItem(LS_POSITION, JSON.stringify(position));
      if (brandName === '') localStorage.removeItem(LS_BRAND_NAME);
      else localStorage.setItem(LS_BRAND_NAME, brandName);
      if (joinLink === '') localStorage.removeItem(LS_JOIN_LINK);
      else localStorage.setItem(LS_JOIN_LINK, joinLink);
    } catch {
      // Quota exceeded: the profile still works for this session.
    }
  };
  const removeButton = (onRemove) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'item-remove';
    b.textContent = t('remove');
    b.addEventListener('click', onRemove);
    return b;
  };
  const renderProducts = () => {
    const list = $('products-list');
    list.replaceChildren();
    products.forEach((p, i) => {
      const item = document.createElement('div');
      item.className = 'profile-item';
      const name = document.createElement('input');
      name.type = 'text';
      name.maxLength = 120;
      name.placeholder = t('productName');
      name.value = p.name;
      name.addEventListener('input', () => { p.name = name.value; persistProfile(); });
      name.addEventListener('change', () => { p.name = name.value.trim(); persistProfile(); renderAssets(); });
      const contents = document.createElement('textarea');
      contents.rows = 3;
      contents.placeholder = t('productContents');
      contents.value = p.contents.join('\n');
      contents.addEventListener('input', () => {
        p.contents = contents.value.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, maxProductContents());
        persistProfile();
      });
      // The visual tiers in the member's words (IM-12): hero, supporting
      // items, accents — the picture prompt reads them, the engine holds no
      // fixed geometry.
      const hero = document.createElement('input');
      hero.type = 'text';
      hero.maxLength = 120;
      hero.placeholder = t('productHero');
      hero.value = p.hierarchy?.hero ?? '';
      const secondary = document.createElement('input');
      secondary.type = 'text';
      secondary.maxLength = 300;
      secondary.placeholder = t('productSecondary');
      secondary.value = (p.hierarchy?.secondary ?? []).join(', ');
      const accent = document.createElement('input');
      accent.type = 'text';
      accent.maxLength = 300;
      accent.placeholder = t('productAccent');
      accent.value = (p.hierarchy?.accent ?? []).join(', ');
      const saveHierarchy = () => {
        const h = {
          ...(hero.value.trim() ? { hero: hero.value.trim() } : {}),
          ...(secondary.value.trim() ? { secondary: secondary.value.split(/[，,、\n]/).map((x) => x.trim()).filter(Boolean).slice(0, 8) } : {}),
          ...(accent.value.trim() ? { accent: accent.value.split(/[，,、\n]/).map((x) => x.trim()).filter(Boolean).slice(0, 8) } : {}),
        };
        if (h.hero === undefined && h.secondary === undefined && h.accent === undefined) delete p.hierarchy;
        else p.hierarchy = h;
        persistProfile();
      };
      for (const el of [hero, secondary, accent]) el.addEventListener('input', saveHierarchy);
      item.append(name, contents, hero, secondary, accent, removeButton(() => { products.splice(i, 1); persistProfile(); renderProducts(); renderAssets(); }));
      list.append(item);
    });
    $('product-add').hidden = products.length >= maxProducts();
  };
  const renderAudience = () => {
    const list = $('audience-list');
    list.replaceChildren();
    audience.forEach((a, i) => {
      const item = document.createElement('div');
      item.className = 'profile-item';
      const name = document.createElement('input');
      name.type = 'text';
      name.maxLength = 120;
      name.placeholder = t('audienceName');
      name.value = a.name;
      name.addEventListener('input', () => { a.name = name.value; persistProfile(); });
      name.addEventListener('change', () => { a.name = name.value.trim(); persistProfile(); });
      const cares = document.createElement('input');
      cares.type = 'text';
      cares.maxLength = 300;
      cares.placeholder = t('audienceCares');
      cares.value = a.cares ?? '';
      cares.addEventListener('input', () => { a.cares = cares.value.trim() || undefined; persistProfile(); });
      const pain = document.createElement('input');
      pain.type = 'text';
      pain.maxLength = 300;
      pain.placeholder = t('audiencePain');
      pain.value = a.pain ?? '';
      pain.addEventListener('input', () => { a.pain = pain.value.trim() || undefined; persistProfile(); });
      item.append(name, cares, pain, removeButton(() => { audience.splice(i, 1); persistProfile(); renderAudience(); }));
      list.append(item);
    });
    $('audience-add').hidden = audience.length >= maxAudience();
  };
  const renderColours = () => {
    const list = $('colours-list');
    list.replaceChildren();
    colours.forEach((c, i) => {
      const row = document.createElement('div');
      row.className = 'colour-item';
      const input = document.createElement('input');
      input.type = 'color';
      input.value = c;
      input.addEventListener('input', () => { colours[i] = input.value; persistProfile(); });
      row.append(input, removeButton(() => { colours.splice(i, 1); persistProfile(); renderColours(); }));
      list.append(row);
    });
    $('colour-add').hidden = colours.length >= maxColours();
  };
  const POSITION_INPUTS = ['word', 'category', 'compared', 'alternatives', 'ladder', 'proof', 'rejected', 'availability-address', 'availability-hours', 'availability-order', 'distinctive-phrase', 'distinctive-marks'];
  const renderPosition = () => {
    $('position-word').value = position?.word ?? '';
    $('position-category').value = position?.category ?? '';
    $('position-compared').value = position?.compared ?? '';
    $('position-alternatives').value = (position?.alternatives ?? []).join(', ');
    $('position-ladder').value = position?.ladder ?? '';
    $('position-proof').value = (position?.proof ?? []).join('\n');
    $('position-rejected').value = (position?.rejected ?? []).join(', ');
    $('position-availability-address').value = position?.availability?.address ?? '';
    $('position-availability-hours').value = position?.availability?.hours ?? '';
    $('position-availability-order').value = position?.availability?.order ?? '';
    $('position-distinctive-phrase').value = position?.distinctive?.phrase ?? '';
    $('position-distinctive-marks').value = (position?.distinctive?.marks ?? []).join(', ');
  };
  // The two gate answers belong to the setup guide; the inputs never reset them.
  const readPosition = () => cleanPosition({
    word: $('position-word').value,
    category: $('position-category').value,
    compared: $('position-compared').value,
    alternatives: $('position-alternatives').value.split(/[，,、]/),
    ladder: $('position-ladder').value,
    proof: $('position-proof').value.split('\n'),
    rejected: $('position-rejected').value.split(/[，,、]/),
    wanted: position?.wanted,
    delivered: position?.delivered,
    availability: { address: $('position-availability-address').value, hours: $('position-availability-hours').value, order: $('position-availability-order').value },
    distinctive: { phrase: $('position-distinctive-phrase').value, marks: $('position-distinctive-marks').value.split(/[，,、]/) },
  });
  for (const name of POSITION_INPUTS) {
    $(`position-${name}`).addEventListener('input', () => { position = readPosition(); persistProfile(); });
  }
  const renderBasics = () => {
    $('brand-name').value = brandName;
    industrySelect.value = industry;
    localeSelect.value = locale;
    $('join-link').value = joinLink;
  };
  $('brand-name').addEventListener('input', () => { brandName = $('brand-name').value.trim().slice(0, 120); persistProfile(); });
  industrySelect.addEventListener('change', () => { industry = industrySelect.value; persistProfile(); });
  localeSelect.addEventListener('change', () => { locale = localeSelect.value; persistProfile(); });
  $('join-link').addEventListener('input', () => { joinLink = $('join-link').value.trim().slice(0, 200); persistProfile(); });
  const renderProfile = () => { renderBasics(); renderProducts(); renderAudience(); renderPosition(); renderColours(); };
  $('product-add').addEventListener('click', () => { products.push({ name: '', contents: [] }); renderProducts(); });
  $('audience-add').addEventListener('click', () => { audience.push({ name: '' }); renderAudience(); });
  $('colour-add').addEventListener('click', () => { colours.push(MEMBER_PALETTE.defaultColour); persistProfile(); renderColours(); });
  // The wire object. Assets ride only on image jobs (a photo's product link
  // lives on the photo); copy jobs carry the text fields. Top-level logo and
  // photos stay unset — the profile is the carrier and wins nothing a job
  // already named.
  // A join link is a web address a phone opens: http or https, with a host —
  // the same rule the contract's joinLinkSchema applies. An invalid value
  // stays typed in the field but never reaches the wire.
  const isJoinLink = (v) => {
    if (v.length === 0 || v.length > 200 || /\s/.test(v)) return false;
    try {
      const url = new URL(v);
      return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname !== '';
    } catch {
      return false;
    }
  };
  const brandProfile = (withAssets) => {
    const p = { industry, locale };
    const story = brandText();
    if (brandName !== '') p.name = brandName;
    if (story) p.story = story;
    const ps = cleanProducts(products);
    if (ps.length) p.products = ps;
    const as = cleanAudience(audience);
    if (as.length) p.audience = as;
    if (position !== undefined) p.position = { ...position };
    if (colours.length) p.colours = [...colours];
    if (isJoinLink(joinLink)) p.join_link = joinLink;
    if (withAssets) {
      if (logo) p.logo = logo;
      if (photos.length) p.photos = photos;
    }
    return Object.keys(p).length ? p : undefined;
  };
  const storageFailed = () => {
    $('assets-state').textContent = t('storeFailed');
    showStatus(t('storeFailed'), { error: true });
  };
  // The record a save writes: the history store plus the working logo and
  // photo references into it. Built and cloned now, written in order.
  const buildRecord = (store) => {
    const logoId = logo ? BV.intern(store, logo) : null;
    const photoRefs = photos.map((p) => ({
      asset: BV.intern(store, p),
      ...(p.product === undefined ? {} : { product: p.product }),
      ...(p.description === undefined ? {} : { description: p.description }),
      ...(p.role === undefined ? {} : { role: p.role }),
    }));
    BV.prune(store, [...(logoId ? [logoId] : []), ...photoRefs.map((r) => r.asset)]);
    return structuredClone({ store, logo: logoId ? { asset: logoId } : null, photos: photoRefs });
  };
  let writeChain = Promise.resolve();
  // Writes are queued. Each one reads the store IndexedDB holds right now,
  // inside the write transaction, applies the change to a copy of that and
  // puts it back, so a version another tab committed is never overwritten by
  // this page's older copy. brandStore becomes the new copy only after the
  // transaction completes. `change(copy)` edits the copy and returns the
  // result; returning `true` from `skip(copy)` writes nothing. Resolves with
  // the result; rejects when the write fails, and then brandStore is
  // unchanged.
  const saveProfile = (change, skip) => {
    const run = writeChain.then(async () => {
      if (!idb) throw new Error('no storage');
      let next = null;
      let result;
      let failure = null;
      await new Promise((resolve, reject) => {
        const tx = idb.transaction(IDB_STORE, 'readwrite');
        const os = tx.objectStore(IDB_STORE);
        const get = os.get(IDB_KEY);
        get.onsuccess = () => {
          try {
            const rec = get.result;
            const base = rec !== null && typeof rec === 'object' ? BV.parseStore(rec.store) : brandStore;
            const copy = structuredClone(base);
            result = change ? change(copy) : undefined;
            next = copy;
            if (skip && skip(copy)) return;
            os.put(buildRecord(copy), IDB_KEY);
          } catch (e) {
            failure = e;
            tx.abort();
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(failure ?? tx.error ?? new Error('transaction aborted'));
      });
      brandStore = next;
      return result;
    });
    writeChain = run.catch(() => {});
    return run;
  };
  const persistAssets = () => {
    saveProfile().catch(storageFailed);
  };
  // The first load after this change moves a localStorage profile into
  // IndexedDB once; the old keys go only after the new copy is written.
  const hasLegacyProfile = [LS_BRAND_STORE, LS_LOGO, LS_PHOTOS].some((k) => localStorage.getItem(k) !== null);
  const removeLegacyProfile = () => {
    localStorage.removeItem(LS_BRAND_STORE);
    localStorage.removeItem(LS_LOGO);
    localStorage.removeItem(LS_PHOTOS);
  };
  if (hasLegacyProfile) {
    // A page that left after the IndexedDB commit but before the key removal
    // leaves old keys next to a stored profile: the stored copy is complete,
    // so only the removal is left.
    try {
      if (!fromIdb) await saveProfile();
      removeLegacyProfile();
    } catch {
      storageFailed();
    }
  }
  // Tests and tools wait on this: the legacy move is finished (or not needed).
  document.documentElement.dataset.profileMigrated = 'true';
  const renderAssets = () => {
    const lp = $('logo-preview');
    const pp = $('photos-preview');
    lp.hidden = !logo;
    if (logo) $('logo-thumb').src = assetToDataUrl(logo);
    pp.hidden = photos.length === 0;
    pp.replaceChildren();
    for (const p of photos) {
      const cell = document.createElement('div');
      cell.className = 'photo-cell';
      const img = document.createElement('img');
      img.src = assetToDataUrl(p);
      img.alt = '';
      const sel = document.createElement('select');
      sel.setAttribute('aria-label', t('photoLinkLabel'));
      const none = document.createElement('option');
      none.value = '';
      none.textContent = t('photoNoProduct');
      sel.append(none);
      for (const prod of cleanProducts(products)) {
        const o = document.createElement('option');
        o.value = prod.name;
        o.textContent = prod.name;
        sel.append(o);
      }
      sel.value = p.product ?? '';
      if (p.product && sel.value === '') {
        // The product was renamed or removed — keep the link visible; the
        // service tolerates links that name no current product.
        const o = document.createElement('option');
        o.value = p.product;
        o.textContent = p.product;
        sel.append(o);
        sel.value = p.product;
      }
      sel.addEventListener('change', () => {
        if (sel.value) p.product = sel.value;
        else delete p.product;
        persistAssets();
      });
      const desc = document.createElement('input');
      desc.type = 'text';
      desc.maxLength = 300;
      desc.value = p.description ?? '';
      desc.placeholder = t('photoDescription');
      desc.setAttribute('aria-label', t('photoDescription'));
      desc.addEventListener('input', () => {
        const v = desc.value.trim();
        if (v) p.description = v;
        else delete p.description;
        persistAssets();
      });
      // The reference role (IM-05): a product photo or a style reference that
      // only guides light, framing, texture and mood.
      const role = document.createElement('select');
      role.setAttribute('aria-label', t('photoRoleLabel'));
      for (const [value, label] of [['product', t('photoRoleProduct')], ['style', t('photoRoleStyle')]]) {
        const o = document.createElement('option');
        o.value = value;
        o.textContent = label;
        role.append(o);
      }
      role.value = p.role ?? 'product';
      role.addEventListener('change', () => {
        if (role.value === 'style') p.role = 'style';
        else delete p.role;
        persistAssets();
      });
      cell.append(img, sel, desc, role, removeButton(() => {
        photos = photos.filter((x) => x !== p);
        persistAssets();
        renderAssets();
      }));
      pp.append(cell);
    }
    const bits = [];
    if (logo) bits.push('logo');
    if (photos.length) bits.push(`${photos.length} photo${photos.length > 1 ? 's' : ''}`);
    $('assets-state').textContent = bits.length ? t('assetsSaved') + bits.join(', ') : t('assetsNone');
  };
  const readFileAsset = (file, maxBytes) =>
    new Promise((resolve) => {
      if (!file || !IMAGE_MIMES.includes(file.type) || file.size > maxBytes) {
        resolve(null);
        return;
      }
      const r = new FileReader();
      r.onload = () => resolve(dataUrlToAsset(r.result));
      r.onerror = () => resolve(null);
      r.readAsDataURL(file);
    });

  // Save the working profile as a version when it differs from the latest
  // one; returns the version number, or null when nothing was ever saved.
  // The drawer's Save, an import and every job call it, so a job always
  // names a version that exists in the history.
  // The commit waits for any pending save and works on the committed store,
  // so a job never names a version storage does not hold. A failed save
  // leaves the previous version, shows the error and returns undefined.
  const wireForStore = (wire) => {
    const out = { ...wire };
    if (out.industry === 'general') delete out.industry;
    if (out.locale === BV.defaultLocale()) delete out.locale;
    return out;
  };
  const commitProfile = async () => {
    const wire = wireForStore(brandProfile(true));
    const now = Date.now();
    let unchanged = false;
    try {
      return await saveProfile(
        (next) => {
          const count = next.versions.length;
          const version = BV.commit(next, wire ?? {}, now);
          unchanged = next.versions.length === count;
          return version;
        },
        () => unchanged,
      );
    } catch {
      storageFailed();
      return undefined;
    }
  };
  // The profile fields a job carries, the version they were saved as, and a
  // log line so the suggestion can read recent briefs. An empty profile adds
  // no version and never blocks a job.
  const jobBrand = async (withAssets, kind, brief) => {
    const profile = brandProfile(withAssets);
    const version = await commitProfile();
    if (version === undefined) return null;
    jobLog = BV.logJob(jobLog, { at: new Date().toISOString(), kind, brief, ...(version ? { brand_profile_version: version } : {}) });
    try {
      localStorage.setItem(LS_JOB_LOG, JSON.stringify(jobLog));
    } catch {
      // Quota exceeded: the log still works for this session.
    }
    return { ...(profile ? { brand_profile: profile } : {}), ...(version ? { brand_profile_version: version } : {}) };
  };
  const fmt = (key, vars) => t(key).replace(/\{(\w+)\}/g, (_, k) => String(vars[k]));
  const dateLabel = (iso) => new Date(iso).toLocaleDateString(lang === 'zh' ? 'zh-TW' : 'en-GB', { year: 'numeric', month: 'short', day: 'numeric' });
  const knowRow = (label, value) => {
    const li = document.createElement('li');
    const b = document.createElement('strong');
    b.textContent = label;
    li.append(b, document.createTextNode(`: ${value}`));
    return li;
  };
  const SG = globalThis.SetupGuide;
  const CHECKLIST = globalThis.SetupChecklist;
  const itemOf = (id) => CHECKLIST.items.find((i) => i.id === id);
  const pick = (text) => text[lang] ?? text.en;
  const welcomeDismissed = () => localStorage.getItem(LS_WELCOME_DISMISSED) === '1';
  // Progress against the setup checklist and the one next step, chosen by
  // code in setup-guide.js. The welcome shows only while nothing is saved.
  const renderGuide = () => {
    const g = SG.evaluate(brandStore, jobLog);
    const list = $('guide-items');
    const nextBox = $('guide-next');
    list.replaceChildren();
    nextBox.replaceChildren();
    $('guide-progress').textContent = fmt('guideProgress', { d: g.done, n: g.total });
    $('guide-bar').max = g.total;
    $('guide-bar').value = g.done;
    for (const row of g.items) {
      const li = document.createElement('li');
      li.className = row.done ? 'done' : 'todo';
      li.textContent = `${row.done ? '✓' : '○'} ${pick(itemOf(row.id).title)} (${row.done ? t('guideDone') : t('guideTodo')})`;
      list.append(li);
    }
    nextBox.hidden = false;
    const head = document.createElement('h4');
    if (g.next === null) {
      head.textContent = t('guideAllDone');
      nextBox.append(head);
    } else if (g.next.id === 'photo-of') {
      head.textContent = fmt('guideNextPhoto', { p: g.next.product });
      const why = document.createElement('p');
      why.textContent = fmt('guideNextPhotoWhy', { p: g.next.product });
      const how = document.createElement('ul');
      for (const line of pick(itemOf('photos').how)) {
        const li = document.createElement('li');
        li.textContent = line;
        how.append(li);
      }
      nextBox.append(head, why, how);
    } else {
      const item = itemOf(g.next.id);
      head.textContent = fmt('guideNextTitle', { t: pick(item.title) });
      const why = document.createElement('p');
      why.textContent = pick(item.reason);
      const how = document.createElement('ul');
      for (const line of pick(item.how)) {
        const li = document.createElement('li');
        li.textContent = line;
        how.append(li);
      }
      nextBox.append(head, why, how);
    }
    const gates = $('guide-gates');
    gates.replaceChildren();
    gates.hidden = g.gates === null;
    for (const gate of g.gates ?? []) {
      const row = document.createElement('div');
      const label = document.createElement('label');
      label.htmlFor = `gate-${gate.id}`;
      label.textContent = pick(gate.question);
      const select = document.createElement('select');
      select.id = `gate-${gate.id}`;
      for (const [value, key] of [['', 'gateNotAnswered'], ['yes', 'gateYes'], ['no', 'gateNo']]) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = t(key);
        select.append(option);
      }
      select.value = gate.answer ?? '';
      select.addEventListener('change', async () => {
        position = cleanPosition({ ...position, [gate.id]: select.value === '' ? undefined : select.value });
        persistProfile();
        await commitProfile();
        renderKnow();
      });
      row.append(label, select);
      if (gate.suggestion !== undefined) {
        const hint = document.createElement('p');
        hint.className = 'hint';
        hint.textContent = pick(gate.suggestion);
        row.append(hint);
      }
      gates.append(row);
    }
    const note = document.createElement('p');
    note.textContent = t('guideNoteNeeded');
    nextBox.append(note);
    const later = $('guide-later');
    later.textContent = t('guideLater') + CHECKLIST.later.map((x) => pick(x.text)).join(' ');
    later.hidden = false;
    // The welcome: three things to add first, nothing required.
    const welcome = $('welcome');
    welcome.hidden = !(g.welcome && !welcomeDismissed());
    $('welcome-text').textContent = t('welcomeText');
    const wl = $('welcome-list');
    wl.replaceChildren();
    for (const id of CHECKLIST.welcome) {
      const li = document.createElement('li');
      const b = document.createElement('strong');
      b.textContent = pick(itemOf(id).title);
      li.append(b, document.createTextNode(`: ${pick(itemOf(id).reason)}`));
      wl.append(li);
    }
    $('welcome-note').textContent = t('guideNoteNeeded');
  };
  const renderKnow = () => {
    renderGuide();
    const last = BV.latest(brandStore);
    const counts = $('know-counts');
    const grid = $('know-photos');
    const hist = $('know-history');
    counts.replaceChildren();
    grid.replaceChildren();
    hist.replaceChildren();
    $('know-history-title').hidden = last === null;
    if (last === null) {
      $('know-version').textContent = t('knowEmpty');
      grid.hidden = true;
      return;
    }
    const s = BV.summary(brandStore, last.version);
    $('know-version').textContent = fmt('knowVersion', { v: s.version, d: dateLabel(s.saved_at) });
    const none = t('knowNone');
    counts.append(
      knowRow(t('knowBrandName'), s.name ?? none),
      knowRow(t('knowJoinLink'), s.join_link ?? none),
      knowRow(t('knowStory'), s.story_chars ? fmt('knowStoryValue', { n: s.story_chars }) : none),
      knowRow(`${t('knowProducts')} (${s.products.length})`, s.products.length ? s.products.map((p) => p.name).join(', ') : none),
      knowRow(`${t('knowAudience')} (${s.audience.length})`, s.audience.length ? s.audience.join(', ') : none),
      knowRow(t('knowPosition'), s.position?.word ?? none),
      knowRow(t('knowPositionCategory'), s.position?.category ?? none),
      knowRow(t('knowPositionLadder'), s.position?.ladder ?? none),
      knowRow(t('knowPositionProof'), s.position?.proof?.length ? s.position.proof.join('; ') : none),
      knowRow(t('knowPositionRejected'), s.position?.rejected?.length ? s.position.rejected.join(', ') : none),
      knowRow(t('knowPositionCompared'), s.position?.compared ?? none),
      knowRow(t('knowPositionAlternatives'), s.position?.alternatives?.length ? s.position.alternatives.join(', ') : none),
      knowRow(t('knowAvailability'), Object.values(s.position?.availability ?? {}).join('; ') || none),
      knowRow(t('knowDistinctive'), [s.position?.distinctive?.phrase, ...(s.position?.distinctive?.marks ?? [])].filter(Boolean).join('; ') || none),
      knowRow(`${t('knowColours')} (${s.colours.length})`, s.colours.length ? s.colours.join(', ') : none),
      knowRow(t('knowLogo'), s.has_logo ? t('knowYes') : none),
      knowRow(t('knowPhotos'), s.photos.length ? String(s.photos.length) : none),
    );
    grid.hidden = s.photos.length === 0;
    for (const ph of s.photos) {
      const cell = document.createElement('figure');
      cell.className = 'know-photo';
      const img = document.createElement('img');
      img.src = assetToDataUrl(ph.asset_data);
      img.alt = ph.description ?? '';
      const cap = document.createElement('figcaption');
      cap.textContent = `${ph.product ? fmt('knowPhotoTag', { p: ph.product }) : t('knowPhotoUnlinked')} · ${ph.description ?? t('knowNoDescription')}`;
      cell.append(img, cap);
      grid.append(cell);
    }
    for (const h of BV.history(brandStore)) {
      const li = document.createElement('li');
      const what = h.version === 1 && h.changes.length === 0
        ? t('knowChangeStart')
        : h.changes.length
          ? h.changes.map((c) => `${c.delta > 0 ? '+' : ''}${c.delta} ${t('knowField')[c.field]}`).join(', ')
          : t('knowChangeNone');
      li.textContent = `v${h.version} · ${dateLabel(h.saved_at)} · ${what}`;
      hist.append(li);
    }
  };

  renderKnow();
  $('welcome-open').addEventListener('click', () => openDrawer());
  $('welcome-dismiss').addEventListener('click', () => {
    localStorage.setItem(LS_WELCOME_DISMISSED, '1');
    $('welcome').hidden = true;
  });

  function refreshSettingsState() {
    brandState.textContent = brandText() ? t('brandSaved') : t('brandEmpty');
    const stored = PROVIDER_IDS.filter((id) => keyFor(id) !== '');
    keysState.textContent = `${t('keysState')}${stored.length ? stored.join(', ') : t('keysNone')}`;
  }
  function openDrawer() {
    brandInput.value = brandText();
    drawer.hidden = false;
    backdrop.hidden = false;
    refreshSettingsState();
    renderAssets();
    renderProfile();
    renderKnow();
    brandInput.focus();
  }
  function closeDrawer() {
    drawer.hidden = true;
    backdrop.hidden = true;
    for (const id of PROVIDER_IDS) $(`key-${id}`).value = '';
  }
  // The drawer holds only this browser's own storage — no auth needed.
  settingsBtn.hidden = false;
  settingsBtn.addEventListener('click', openDrawer);
  $('close-drawer').addEventListener('click', closeDrawer);
  backdrop.addEventListener('click', closeDrawer);

  $('save-settings').addEventListener('click', async () => {
    const text = brandInput.value.trim();
    if (text) localStorage.setItem(LS_BRAND, text);
    else localStorage.removeItem(LS_BRAND);
    for (const id of PROVIDER_IDS) {
      const value = $(`key-${id}`).value.trim();
      if (value) localStorage.setItem(lsKey(id), value);
      $(`key-${id}`).value = '';
    }
    refreshSettingsState();
    await commitProfile();
    renderKnow();
  });
  $('clear-settings').addEventListener('click', () => {
    localStorage.removeItem(LS_BRAND);
    localStorage.removeItem(LS_BRIEF);
    localStorage.removeItem(LS_VERSIONS);
    localStorage.removeItem(LS_APPROVED);
    localStorage.removeItem(LS_ASSUMPTIONS);
    localStorage.removeItem(LS_QUESTIONS);
    localStorage.removeItem(LS_REMINDERS);
    localStorage.removeItem(LS_LOGO);
    localStorage.removeItem(LS_PHOTOS);
    localStorage.removeItem(LS_IVERSIONS);
    localStorage.removeItem(LS_ADOPTED);
    localStorage.removeItem(LS_PRODUCTS);
    localStorage.removeItem(LS_AUDIENCE);
    localStorage.removeItem(LS_POSITION);
    localStorage.removeItem(LS_COLOURS);
    localStorage.removeItem(LS_BRAND_NAME);
    localStorage.removeItem(LS_JOIN_LINK);
    localStorage.removeItem(LS_BRAND_STORE);
    localStorage.removeItem(LS_JOB_LOG);
    localStorage.removeItem(LS_WELCOME_DISMISSED);
    brandStore = BV.emptyStore();
    jobLog = [];
    if (idb) {
      writeChain = writeChain.then(() => idbTx(idb, 'readwrite', (os) => os.delete(IDB_KEY))).catch(storageFailed);
    }
    if (idb) {
      posterChain = posterChain.then(() => idbTx(idb, 'readwrite', (os) => os.delete(IDB_POSTER_KEY))).then(() => markPosterSaved(0)).catch(storageFailed);
    }
    for (const id of PROVIDER_IDS) localStorage.removeItem(lsKey(id));
    logo = null;
    photos = [];
    products = [];
    audience = [];
    position = undefined;
    colours = [];
    brandName = '';
    industry = 'general';
    locale = BV.defaultLocale();
    joinLink = '';
    localStorage.removeItem(LS_INDUSTRY);
    localStorage.removeItem(LS_LOCALE);
    brandInput.value = '';
    refreshSettingsState();
    renderAssets();
    renderProfile();
    renderKnow();
    resetSession();
  });

  $('export-profile').addEventListener('click', () => {
    // One JSON file: the same shape the job contract carries.
    const draft = brandInput.value.trim();
    const profile = { ...brandProfile(true), ...(draft ? { story: draft } : {}) };
    const blob = new Blob([JSON.stringify(profile, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'brand-profile.json';
    a.click();
    URL.revokeObjectURL(a.href);
  });
  $('import-profile-btn').addEventListener('click', () => $('import-profile').click());
  $('import-profile').addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch {
      $('profile-state').textContent = t('importBad');
      return;
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      $('profile-state').textContent = t('importBad');
      return;
    }
    const story = typeof data.story === 'string' ? data.story.trim().slice(0, config.limits.max_brand_text_chars ?? 50000) : '';
    if (story) {
      localStorage.setItem(LS_BRAND, story);
      brandInput.value = story;
    }
    products = cleanProducts(data.products);
    audience = cleanAudience(data.audience);
    position = cleanPosition(data.position);
    colours = cleanColours(data.colours);
    brandName = cleanText(data.name, 120) ?? '';
    industry = (config.industries ?? []).includes(data.industry) ? data.industry : 'general';
    locale = (config.locales ?? []).includes(data.locale) ? data.locale : BV.defaultLocale();
    joinLink = typeof data.join_link === 'string' && isJoinLink(data.join_link.trim()) ? data.join_link.trim() : '';
    persistProfile();
    if (isAsset(data.logo)) logo = data.logo;
    if (Array.isArray(data.photos)) {
      photos = data.photos.filter(isAsset).slice(0, 6)
        .map((p) => ({
          mime_type: p.mime_type,
          data: p.data,
          ...(typeof p.product === 'string' && p.product.trim() !== '' ? { product: p.product.trim().slice(0, 120) } : {}),
          ...(typeof p.description === 'string' && p.description.trim() !== '' ? { description: p.description.trim().slice(0, 300) } : {}),
        }));
    }
    persistAssets();
    await commitProfile();
    refreshSettingsState();
    renderAssets();
    renderProfile();
    renderKnow();
    $('profile-state').textContent = t('importDone');
  });

  $('logo-input').addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const asset = await readFileAsset(file, config.limits.max_logo_bytes ?? 1_000_000);
    if (!asset) {
      $('assets-state').textContent = t('assetsTooBig');
      return;
    }
    logo = asset;
    persistAssets();
    renderAssets();
  });

  $('photos-input').addEventListener('change', async (event) => {
    const files = [...(event.target.files ?? [])];
    event.target.value = '';
    if (!files.length) return;
    const maxPhotos = config.limits.max_photos ?? 6;
    const maxBytes = config.limits.max_photo_bytes ?? 4_000_000;
    // New photos join the saved ones, up to the limit; nothing is replaced.
    const next = [...photos];
    let dropped = false;
    for (const file of files) {
      if (next.length >= maxPhotos) {
        dropped = true;
        break;
      }
      const asset = await readFileAsset(file, maxBytes);
      if (asset) next.push(asset);
      else dropped = true;
    }
    photos = next;
    persistAssets();
    renderAssets();
    if (dropped) $('assets-state').textContent = t('assetsTooBig');
  });
  $('brand-file').addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const max = config.limits.max_brand_text_chars;
    let text = await file.text();
    if (text.length > max) {
      text = text.slice(0, max);
      brandState.textContent = t('brandTooLong');
    }
    brandInput.value = text;
    event.target.value = '';
  });

  // Session gate -----------------------------------------------------
  function showGate(textKey, { signIn = false } = {}) {
    gate.hidden = false;
    workspace.hidden = true;
    $('gate-text').textContent = t(textKey);
    $('signin-link').hidden = !signIn;
  }

  async function start() {
    let me;
    try {
      const res = await fetch('/auth/me');
      me = await res.json();
    } catch {
      showGate('gateUnavailable');
      return;
    }
    if (!me?.signed_in) {
      showGate('gateSignIn', { signIn: true });
      return;
    }
    $('signed-in').hidden = false;
    $('user-label').textContent = me.email ?? '';
    if (!me.invited) {
      showGate('gateNotInvited');
      return;
    }
    try {
      const res = await fetch('/v1/config');
      if (!res.ok) throw new Error('config');
      config = await res.json();
    } catch {
      showGate('gateUnavailable');
      return;
    }
    for (const p of config.providers) {
      const option = document.createElement('option');
      option.value = p.id;
      option.textContent = p.id === 'xai' ? 'xAI (Grok)' : p.id === 'openai' ? 'OpenAI' : 'Gemini';
      providerSelect.append(option);
    }
    const industryLabels = t('industryValues');
    industrySelect.replaceChildren();
    for (const id of config.industries ?? []) {
      const option = document.createElement('option');
      option.value = id;
      option.textContent = industryLabels[id] ?? id;
      industrySelect.append(option);
    }
    localeSelect.replaceChildren();
    for (const id of config.locales ?? []) {
      const option = document.createElement('option');
      option.value = id;
      option.textContent = id;
      localeSelect.append(option);
    }
    if (!(config.industries ?? []).includes(industry)) industry = 'general';
    if (!(config.locales ?? []).includes(locale)) locale = BV.defaultLocale();
    industrySelect.value = industry;
    localeSelect.value = locale;
    persistProfile();
    const last = localStorage.getItem(LS_PROVIDER);
    if (last && config.providers.some((p) => p.id === last)) providerSelect.value = last;
    const lastMode = localStorage.getItem(LS_TEXT_MODE);
    if (lastMode === 'compose' || lastMode === 'model') textModeSelect.value = lastMode;
    for (const sel of [formatSelect, eFormat]) {
      sel.replaceChildren();
      for (const f of config.formats ?? []) {
        const option = document.createElement('option');
        option.value = f.id;
        option.textContent = f.label;
        sel.append(option);
      }
    }
    initTemplatePicker();
    const lastFormat = localStorage.getItem(LS_FORMAT);
    if (lastFormat && (config.formats ?? []).some((f) => f.id === lastFormat)) formatSelect.value = lastFormat;
    briefInput.value = localStorage.getItem(LS_BRIEF) || '';
    versions = loadVersions();
    assumptions = loadAssumptions();
    questions = loadQuestions();
    ({ reminders, noteFacts, adjustTitle, fieldOrder, replyLines } = loadReminders());
    approved = loadApproved();
    if (versions.length > 0) {
      selected = versions.length - 1;
      renderVersions();
      renderAssumptions();
      renderReminders();
      renderQuestions();
      resultBox.hidden = false;
    }
    await loadImageVersions();
    renderFinal();
    form.dataset.ready = 'true';
    submitBtn.disabled = false;
    if (imageVersions.length > 0) {
      iselected = imageVersions.length - 1;
      renderIVersions();
      showImageVersion(iselected);
      setStage(adopted >= 0 ? 'adopted' : 'image');
    } else if (approved >= 0) {
      setStage('approved');
    } else if (versions.length > 0) {
      setStage('copy');
    }
  }
  providerSelect.addEventListener('change', () => localStorage.setItem(LS_PROVIDER, providerSelect.value));
  textModeSelect.addEventListener('change', () => localStorage.setItem(LS_TEXT_MODE, textModeSelect.value));
  formatSelect.addEventListener('change', () => localStorage.setItem(LS_FORMAT, formatSelect.value));

  // Template picker (issue 136): templates come from /v1/config; the member
  // filters by purpose and category and picks one thumbnail. Choosing a
  // purpose preselects the default template for it. Render only: the
  // thumbnail is a schematic of the template's zones, drawn from its data.
  const purposeSelect = $('purpose-select');
  const categorySelect = $('category-select');
  const templateGrid = $('template-grid');
  const eTemplate = $('e-template');
  const SVG_NS = 'http://www.w3.org/2000/svg';
  let selectedTemplate = '';
  const templateName = (tpl) => tpl.name?.[lang === 'zh' ? 'zh-TW' : 'en'] || tpl.id;
  const purposeName = (id) => STRINGS[lang]['purpose_' + id] ?? id;
  const templateCategories = (tpl) => (Array.isArray(tpl.category) ? tpl.category : [tpl.category].filter(Boolean));
  const defaultFor = (purpose) => {
    const list = (config.templates ?? []).filter((x) => x.purpose === purpose);
    return list.find((x) => x.default_for_purpose) ?? list[0];
  };

  function thumbnail(tpl) {
    const th = tpl.thumb;
    const svg = document.createElementNS(SVG_NS, 'svg');
    const w = th?.canvas?.width ?? 4;
    const h = th?.canvas?.height ?? 5;
    svg.setAttribute('viewBox', '0 0 1 ' + h / w);
    svg.setAttribute('aria-hidden', 'true');
    const rect = (box, fill, opacity) => {
      const r = document.createElementNS(SVG_NS, 'rect');
      r.setAttribute('x', box[0]);
      r.setAttribute('y', (box[1] * h) / w);
      r.setAttribute('width', box[2]);
      r.setAttribute('height', (box[3] * h) / w);
      r.setAttribute('fill', fill);
      if (opacity !== undefined) r.setAttribute('fill-opacity', opacity);
      svg.append(r);
    };
    for (const b of th?.backings ?? []) rect(b.box, MEMBER_PALETTE.backing, b.opacity);
    for (const z of th?.zones ?? []) {
      if (z.kind === 'picture') rect(z.box, MEMBER_PALETTE.picture, 0.55);
      else if (z.kind === 'text') rect([z.box[0], z.box[1] + z.box[3] * 0.25, z.box[2] * 0.7, z.box[3] * 0.4], MEMBER_PALETTE.text, 0.85);
      else rect(z.box, MEMBER_PALETTE.accent, 0.9);
    }
    return svg;
  }

  function renderTemplateGrid() {
    const purpose = purposeSelect.value;
    const category = categorySelect.value;
    templateGrid.replaceChildren();
    for (const tpl of config.templates ?? []) {
      if ((purpose && tpl.purpose !== purpose) || (category && !templateCategories(tpl).includes(category))) continue;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'template-card';
      card.setAttribute('role', 'radio');
      card.dataset.template = tpl.id;
      card.setAttribute('aria-checked', String(tpl.id === selectedTemplate));
      const name = document.createElement('span');
      name.className = 't-name';
      name.textContent = templateName(tpl);
      card.append(thumbnail(tpl), name);
      card.addEventListener('click', () => {
        selectedTemplate = tpl.id;
        localStorage.setItem(LS_TEMPLATE, tpl.id);
        renderTemplateGrid();
        syncTextModeOffer();
      });
      templateGrid.append(card);
    }
  }

  // A code-text-only template (compose_only, template 1.4) draws its own
  // text: the picker offers no model-text mode for it, and a stored model
  // choice falls back to compose while it is selected.
  const selectedTemplateRecord = () => (config.templates ?? []).find((x) => x.id === selectedTemplate);
  function syncTextModeOffer() {
    const only = selectedTemplateRecord()?.compose_only === true;
    const opt = textModeSelect.querySelector('option[value="model"]');
    if (opt) {
      opt.hidden = only;
      opt.disabled = only;
    }
    if (only && textModeSelect.value === 'model') {
      textModeSelect.value = 'compose';
      localStorage.setItem(LS_TEXT_MODE, 'compose');
    }
  }

  function initTemplatePicker() {
    const list = config.templates ?? [];
    $('template-picker').hidden = list.length === 0;
    const fill = (sel, values, label) => {
      sel.replaceChildren();
      const all = document.createElement('option');
      all.value = '';
      all.textContent = t('allOption');
      sel.append(all);
      for (const v of values) {
        const o = document.createElement('option');
        o.value = v;
        o.textContent = label(v);
        sel.append(o);
      }
    };
    fill(purposeSelect, [...new Set(list.map((x) => x.purpose))], purposeName);
    fill(categorySelect, [...new Set(list.flatMap(templateCategories))], (c) => c);
    eTemplate.replaceChildren();
    for (const tpl of list) {
      const o = document.createElement('option');
      o.value = tpl.id;
      o.textContent = templateName(tpl);
      eTemplate.append(o);
    }
    const last = localStorage.getItem(LS_TEMPLATE);
    selectedTemplate = list.some((x) => x.id === last) ? last : (defaultFor('conversion') ?? list[0])?.id ?? '';
    renderTemplateGrid();
    syncTextModeOffer();
  }
  purposeSelect.addEventListener('change', () => {
    const d = purposeSelect.value ? defaultFor(purposeSelect.value) : undefined;
    if (d) selectedTemplate = d.id;
    renderTemplateGrid();
    syncTextModeOffer();
  });
  categorySelect.addEventListener('change', renderTemplateGrid);

  // Versions in this browser -------------------------------------------
  const isDraft = (d) =>
    d &&
    typeof d === 'object' &&
    typeof d.headline === 'string' &&
    typeof d.sub === 'string' &&
    typeof d.body === 'string' &&
    Array.isArray(d.selling_points) &&
    typeof d.cta === 'string';

  function loadVersions() {
    try {
      const raw = JSON.parse(localStorage.getItem(LS_VERSIONS) || '[]');
      return Array.isArray(raw) ? raw.filter((v) => v && typeof v === 'object' && isDraft(v.draft)) : [];
    } catch {
      return [];
    }
  }

  function loadApproved() {
    const n = Number.parseInt(localStorage.getItem(LS_APPROVED) || '', 10);
    return n >= 1 && n <= versions.length ? n - 1 : -1;
  }

  const isGivenValue = (x) =>
    x && typeof x === 'object' && typeof x.value === 'string' && typeof x.given === 'boolean';

  function loadAssumptions() {
    const a = loadJson(LS_ASSUMPTIONS, null);
    return a && isGivenValue(a.purpose) && isGivenValue(a.audience) && isGivenValue(a.platform) ? a : null;
  }

  function loadReminders() {
    const r = loadJson(LS_REMINDERS, null);
    const ok = r && typeof r === 'object' && r.reminders && typeof r.reminders.title === 'string' && Array.isArray(r.reminders.items);
    const order = r && Array.isArray(r.fieldOrder) && r.fieldOrder.every((f) => typeof f === 'string') && r.fieldOrder.length > 0 ? r.fieldOrder : DEFAULT_FIELD_ORDER;
    const lines = r && r.replyLines && typeof r.replyLines === 'object' ? r.replyLines : {};
    const nf = r && r.noteFacts;
    return {
      reminders: ok ? r.reminders : null,
      noteFacts: nf && typeof nf.proof_supplied === 'boolean' && typeof nf.date_named === 'boolean' ? { proof_supplied: nf.proof_supplied, date_named: nf.date_named } : null,
      adjustTitle: r && typeof r.adjustTitle === 'string' ? r.adjustTitle : '',
      fieldOrder: order,
      replyLines: { assumptions: typeof lines.assumptions === 'string' ? lines.assumptions : '', scope: typeof lines.scope === 'string' ? lines.scope : '', reply: typeof lines.reply === 'string' ? lines.reply : '' },
    };
  }

  function loadQuestions() {
    const qs = loadJson(LS_QUESTIONS, []);
    return Array.isArray(qs) ? qs.filter((q) => q && typeof q.text === 'string') : [];
  }

  const saveVersions = () => localStorage.setItem(LS_VERSIONS, JSON.stringify(versions));
  const saveMeta = () => {
    localStorage.setItem(LS_ASSUMPTIONS, JSON.stringify(assumptions));
    localStorage.setItem(LS_QUESTIONS, JSON.stringify(questions));
    localStorage.setItem(LS_REMINDERS, JSON.stringify({ reminders, noteFacts, adjustTitle, fieldOrder, replyLines }));
  };

  function resetSession() {
    versions = [];
    assumptions = null;
    questions = [];
    reminders = null;
    noteFacts = null;
    adjustTitle = '';
    fieldOrder = DEFAULT_FIELD_ORDER;
    replyLines = { assumptions: '', scope: '', reply: '' };
    selected = -1;
    approved = -1;
    briefInput.value = '';
    commentInput.value = '';
    resultBox.hidden = true;
    finalBox.hidden = true;
    clearPoster();
    setStage('empty');
    $('versions').replaceChildren();
    $('assumptions').hidden = true;
    $('scope-line').hidden = true;
    $('questions').replaceChildren();
    $('questions').hidden = true;
    $('questions-intro').hidden = true;
    renderReminders();
    $('revise-target').textContent = '';
  }

  function clearPoster() {
    imageVersions = [];
    posterKnown = 0;
    posterFresh = true;
    iselected = -1;
    adopted = -1;
    posterBox.hidden = true;
    posterImg.removeAttribute('src');
    posterGaps.hidden = true;
    $('iversions').replaceChildren();
    if (posterUrl) {
      URL.revokeObjectURL(posterUrl);
      posterUrl = '';
    }
  }

  // The three copy versions render as cards, each with its plain-language
  // angle label, the five copy fields and Copy / Revise / Approve actions.
  function renderVersions() {
    const wrap = $('versions');
    wrap.replaceChildren();
    versions.forEach((v, i) => {
      const card = document.createElement('div');
      card.className = 'version-card';
      if (i === selected) card.classList.add('selected');
      const label = document.createElement('p');
      label.className = 'v-label';
      label.textContent = `v${i + 1}${v.angle ? ` · ${v.angle}` : ''}${i === approved ? ` (${t('approvedTag')})` : ''}`;
      card.append(label);
      // Each field of the version as an element; the card appends them in the
      // order of the output template (fieldOrder, from the service).
      const parts = {};
      if (v.feeling) {
        const f = document.createElement('p');
        f.className = 'v-feeling hint';
        f.textContent = v.feeling;
        parts.feeling = f;
      }
      const h = document.createElement('h2');
      h.textContent = v.draft.headline;
      parts.headline = h;
      const sub = document.createElement('p');
      sub.className = 'sub';
      sub.textContent = v.draft.sub;
      parts.sub = sub;
      const body = document.createElement('p');
      body.textContent = v.draft.body;
      parts.body = body;
      if (v.note) {
        const note = document.createElement('p');
        note.className = 'v-note';
        note.textContent = v.note;
        parts.note = note;
      }
      const points = document.createElement('ul');
      for (const point of v.draft.selling_points) {
        const li = document.createElement('li');
        li.textContent = point;
        points.append(li);
      }
      parts.selling_points = points;
      const cta = document.createElement('p');
      cta.className = 'cta';
      const ctaSpan = document.createElement('span');
      ctaSpan.textContent = v.draft.cta;
      cta.append(ctaSpan);
      parts.cta = cta;
      const row = document.createElement('div');
      row.className = 'form-row';
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'v-copy';
      copyBtn.textContent = t('copy');
      copyBtn.addEventListener('click', () => void copyText(draftAsMarkdown(v.draft)));
      const cardRevise = document.createElement('button');
      cardRevise.type = 'button';
      cardRevise.className = 'v-revise';
      cardRevise.textContent = t('reviseThis');
      cardRevise.addEventListener('click', () => selectVersion(i));
      const cardApprove = document.createElement('button');
      cardApprove.type = 'button';
      cardApprove.className = 'primary v-approve';
      cardApprove.textContent = t('approve');
      cardApprove.addEventListener('click', () => approveVersion(i));
      row.append(copyBtn, cardRevise, cardApprove);
      for (const name of fieldOrder) if (parts[name]) card.append(parts[name]);
      // The "you can adjust" block is the one place for plain hints and the
      // suggestion lines; both arrive as member text and each line shows once.
      {
        const seen = new Set();
        const lines = [...(Array.isArray(v.adjust) ? v.adjust : []), ...(Array.isArray(v.hints) ? v.hints : [])].filter((line) => {
          const key = line.trim().toLowerCase();
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        if (lines.length > 0) {
          const block = document.createElement('div');
          block.className = 'v-adjust hint';
          if (adjustTitle) {
            const head = document.createElement('p');
            head.textContent = adjustTitle;
            block.append(head);
          }
          const ul = document.createElement('ul');
          for (const line of lines) {
            const li = document.createElement('li');
            li.textContent = line;
            ul.append(li);
          }
          block.append(ul);
          card.append(block);
        }
      }
      card.append(row);
      wrap.append(card);
    });
    const base = selected >= 0 ? versions[selected] : null;
    $('revise-target').textContent = base
      ? `(${t('basedOn')} v${selected + 1}${base.angle ? ` · ${base.angle}` : ''})`
      : '';
  }

  // Picking Revise on a card marks it as the comment's base version.
  function selectVersion(i) {
    selected = i;
    renderVersions();
    commentInput.focus();
  }

  // Approve: no model call — the final copy is that version as is.
  function approveVersion(i) {
    approved = i;
    localStorage.setItem(LS_APPROVED, String(approved + 1));
    renderVersions();
    renderFinal();
    setStage('approved');
    hideStatus();
  }

  // One muted line: what the service assumed about purpose, audience and
  // platform — member-given values marked "you said", the rest "assumed".
  function renderAssumptions() {
    const line = $('assumptions');
    const scope = $('scope-line');
    // The strategist's reply (a plain text node, never markup).
    const reply = $('strategist-reply');
    reply.textContent = replyLines.reply;
    reply.hidden = replyLines.reply === '';
    scope.textContent = replyLines.scope;
    scope.hidden = replyLines.scope === '';
    // The service's assumptions line (the reply rules' wording) wins.
    if (replyLines.assumptions) {
      line.textContent = replyLines.assumptions;
      line.hidden = false;
      return;
    }
    if (!assumptions) {
      line.hidden = true;
      line.textContent = '';
      return;
    }
    const fields = [
      ['assumptionsPurpose', assumptions.purpose],
      ['assumptionsAudience', assumptions.audience],
      ['assumptionsPlatform', assumptions.platform],
    ];
    const parts = [];
    for (const [labelKey, field] of fields) {
      if (!isGivenValue(field)) continue;
      const value =
        labelKey === 'assumptionsPurpose'
          ? (t('purposeValues')[field.value] ?? field.value)
          : labelKey === 'assumptionsPlatform'
            ? (t('optionValues')[field.value] ?? field.value)
            : field.value;
      parts.push(`${t(labelKey)}: ${value} (${field.given ? t('youSaid') : t('assumed')})`);
    }
    line.textContent = parts.join(' · ');
    line.hidden = parts.length === 0;
  }

  // The pending questions, numbered — the member answers "1. …" in the
  // comment box and the service applies the answer on the next revise.
  function renderQuestions() {
    const list = $('questions');
    list.replaceChildren();
    for (const q of questions) {
      const li = document.createElement('li');
      li.textContent = q.text;
      // The choices are numbered too; answering "1: 2" picks the second one.
      if (Array.isArray(q.options) && q.options.length > 0) {
        const choices = document.createElement('ol');
        choices.className = 'q-options';
        for (const option of q.options) {
          const c = document.createElement('li');
          c.textContent = option;
          choices.append(c);
        }
        li.append(choices);
      }
      list.append(li);
    }
    list.hidden = questions.length === 0;
    $('questions-intro').hidden = questions.length === 0;
  }

  // The situational notes of a draft, under their title from the service.
  function renderReminders() {
    const box = $('reminders');
    const items = reminders && Array.isArray(reminders.items) ? reminders.items : [];
    box.hidden = items.length === 0;
    $('reminders-title').textContent = reminders ? reminders.title : '';
    $('reminders-list').replaceChildren(
      ...items.map((text) => {
        const li = document.createElement('li');
        li.textContent = text;
        return li;
      }),
    );
  }

  // The job result holds {versions, assumptions, questions, prompt_version}.
  // A draft returns three versions, a revision one; each becomes a card whose
  // five copy fields are the draft that approval and image jobs take.
  function addVersions(result, comment, from) {
    if (typeof result.adjust_title === 'string') adjustTitle = result.adjust_title;
    for (const v of result.versions ?? []) {
      // hints and adjust are member text, not part of the five copy fields.
      const { angle = null, feeling = null, hints = [], adjust, note, ...draft } = v;
      // A revision keeps the adjust lines and the note of the version it was made from.
      const kept = adjust ?? (from ? (versions[from - 1]?.adjust ?? []) : []);
      const keptNote = note ?? (from ? versions[from - 1]?.note : undefined);
      versions.push({ draft, angle, feeling, hints, adjust: kept, note: keptNote, comment, from });
    }
    if (Array.isArray(result.field_order) && result.field_order.length > 0) fieldOrder = result.field_order;
    replyLines = { assumptions: result.assumptions_line ?? '', scope: result.scope_line ?? '', reply: result.reply ?? '' };
    if (result.reminders) reminders = result.reminders;
    if (result.note_facts) noteFacts = result.note_facts;
    if (result.assumptions) assumptions = result.assumptions;
    if (Array.isArray(result.questions)) questions = result.questions;
    selected = versions.length - 1;
    saveVersions();
    saveMeta();
    renderVersions();
    renderAssumptions();
    renderReminders();
    renderQuestions();
    resultBox.hidden = false;
  }

  // Copy job ---------------------------------------------------------
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function pollJob(jobId) {
    for (;;) {
      await sleep(POLL_MS);
      const res = await fetch(`/v1/copy-jobs/${encodeURIComponent(jobId)}`);
      const body = await res.json().catch(() => ({}));
      if (res.status !== 200) return { status: 'failed', error: body?.error ?? { code: 'internal_error' } };
      if (body.status === 'done' || body.status === 'failed') return body;
      const step = { writing: 'stepWriting', checking: 'stepChecking', improving: 'stepImproving', translating: 'stepTranslating' }[body.step];
      showStatus(t(body.status === 'queued' ? 'queued' : (step ?? 'running')));
    }
  }

  // The copy is done once its versions exist; the strategist's reply can
  // settle onto the result a moment later (one bounded repair call). Poll the
  // finished job briefly and patch a late reply into the rendered lines.
  const REPLY_POLL_TIMES = 24;
  async function pickUpReply(jobId) {
    for (let i = 0; i < REPLY_POLL_TIMES; i += 1) {
      await sleep(POLL_MS);
      let body;
      try {
        const res = await fetch(`/v1/copy-jobs/${encodeURIComponent(jobId)}`);
        body = await res.json().catch(() => ({}));
      } catch {
        return;
      }
      const reply = body?.result?.reply;
      if (typeof reply !== 'string' || reply === '' || reply === replyLines.reply) return;
      replyLines.reply = reply;
      saveMeta();
      renderAssumptions();
      return;
    }
  }

  // The chosen provider's config row and stored key, or null (and the
  // member told to add the key in Settings).
  function providerAuth() {
    const provider = providerSelect.value;
    const entry = config.providers.find((p) => p.id === provider);
    const key = keyFor(provider);
    if (!entry || !key) {
      showStatus(t('needKey'), { error: true });
      openDrawer();
      return null;
    }
    return { provider, entry, key };
  }

  async function submitJob(payload, auth) {
    const res = await fetch('/v1/copy-jobs', {
      method: 'POST',
      headers: { 'content-type': 'application/json', [auth.entry.key_header]: auth.key },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status !== 202) return { status: 'failed', error: body?.error ?? { code: 'internal_error' } };
    return pollJob(body.job_id);
  }

  const setBusy = (on) => {
    busy = on;
    submitBtn.disabled = on;
    reviseBtn.disabled = on;
  };

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    const auth = providerAuth();
    if (!auth) return;
    const brief = briefInput.value.trim();
    setBusy(true);
    showStatus(t('queued'));
    const brand = await jobBrand(false, 'copy', brief);
    if (!brand) {
      setBusy(false);
      return;
    }
    try {
      const job = await submitJob(
        { brief, brand_text: brandText(), provider: auth.provider, ...brand },
        auth,
      );
      if (job.status === 'done' && job.result) {
        addVersions(job.result, null, null);
        setStage('copy');
        hideStatus();
        void pickUpReply(job.job_id);
      } else {
        showStatus(codeMessage(job?.error?.code), { error: true });
      }
    } catch {
      showStatus(t('errNetwork'), { error: true });
    } finally {
      setBusy(false);
    }
  });

  briefInput.addEventListener('input', () => localStorage.setItem(LS_BRIEF, briefInput.value));

  reviseForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy || selected < 0) return;
    const comment = commentInput.value.trim();
    if (!comment) {
      showStatus(t('needComment'), { error: true });
      return;
    }
    const auth = providerAuth();
    if (!auth) return;
    const brief = briefInput.value.trim();
    const v = versions[selected];
    const from = selected + 1;
    const brand = await jobBrand(false, 'copy', brief);
    if (!brand) return;
    setBusy(true);
    showStatus(t('queued'));
    try {
      const job = await submitJob(
        {
          brief,
          brand_text: brandText(),
          provider: auth.provider,
          previous: v.draft,
          ...(v.angle ? { angle: v.angle } : {}),
          ...(v.feeling ? { feeling: v.feeling } : {}),
          ...(assumptions ? { assumptions } : {}),
          ...(questions.length ? { questions } : {}),
          ...(noteFacts ? { note_facts: noteFacts } : {}),
          comment,
          ...brand,
        },
        auth,
      );
      if (job.status === 'done' && job.result) {
        addVersions(job.result, comment, from);
        commentInput.value = '';
        setStage('copy');
        hideStatus();
        void pickUpReply(job.job_id);
      } else {
        showStatus(codeMessage(job?.error?.code), { error: true });
      }
    } catch {
      showStatus(t('errNetwork'), { error: true });
    } finally {
      setBusy(false);
    }
  });

  const draftAsMarkdown = (d) =>
    [`# ${d.headline}`, '', d.sub, '', d.body, '', ...d.selling_points.map((p) => `- ${p}`), '', d.cta, ''].join('\n');

  function renderFinal() {
    if (approved < 0 || approved >= versions.length) {
      finalBox.hidden = true;
      return;
    }
    $('final-version').textContent = `v${approved + 1}`;
    $('final-text').textContent = draftAsMarkdown(versions[approved].draft);
    finalBox.hidden = false;
  }

  const copyText = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      showStatus(t('copied'));
    } catch {
      showStatus(t('copyFailed'), { error: true });
    }
  };

  $('final-copy').addEventListener('click', () => {
    if (approved >= 0) void copyText(draftAsMarkdown(versions[approved].draft));
  });
  $('final-download').addEventListener('click', () => {
    if (approved < 0) return;
    const url = URL.createObjectURL(new Blob([draftAsMarkdown(versions[approved].draft)], { type: 'text/markdown' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `poster-copy-v${approved + 1}.md`;
    a.click();
    URL.revokeObjectURL(url);
  });

  // Poster image -------------------------------------------------------
  // The approval hash pins the image job to the exact copy the member
  // approved: the sha256 of the same canonical Markdown the .md download
  // writes.
  const approvedHash = async (draft) => {
    const bytes = new TextEncoder().encode(draftAsMarkdown(draft));
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  };

  async function pollImageJob(jobId) {
    for (;;) {
      await sleep(POLL_MS);
      const res = await fetch(`/v1/image-jobs/${encodeURIComponent(jobId)}`);
      const body = await res.json().catch(() => ({}));
      if (res.status !== 200) return { status: 'failed', error: body?.error ?? { code: 'internal_error' } };
      if (body.status === 'done' || body.status === 'failed') return body;
      showStatus(t('drawing'));
    }
  }

  async function submitImageJob(payload, auth) {
    const headers = { 'content-type': 'application/json' };
    if (auth) headers[auth.entry.key_header] = auth.key;
    const res = await fetch('/v1/image-jobs', { method: 'POST', headers, body: JSON.stringify(payload) });
    const body = await res.json().catch(() => ({}));
    return res.status === 202
      ? pollImageJob(body.job_id)
      : { status: 'failed', error: body?.error ?? { code: 'internal_error' } };
  }

  // --- poster versions (stage 2b) ----------------------------------------
  // The chain lives in this browser like the copy versions: each record
  // keeps the raw picture the model returned (the compose input), the copy,
  // hash, format, layout and text_mode, plus the comment and the 1-based
  // parent index. A revision sends the previous version back in the job
  // body; the service stores nothing.
  const isImageVersion = (v) =>
    v &&
    typeof v === 'object' &&
    isDraft(v.copy) &&
    isAsset(v.picture) &&
    typeof v.png === 'string' &&
    typeof v.format === 'string' &&
    typeof v.layout === 'string' &&
    (v.text_mode === 'compose' || v.text_mode === 'model') &&
    (v.comment === null || typeof v.comment === 'string') &&
    (v.parent === null || Number.isInteger(v.parent));

  // Reads the saved poster versions from IndexedDB. Versions an older page
  // kept in localStorage move into IndexedDB once; the old keys go only after
  // the new copy is committed.
  async function loadImageVersions() {
    let record = null;
    try {
      if (idb) record = await idbTx(idb, 'readonly', (os) => os.get(IDB_POSTER_KEY));
    } catch {
      record = null;
    }
    if (record && Array.isArray(record.versions)) {
      imageVersions = record.versions.filter(isImageVersion);
      const n = Number.isInteger(record.adopted) ? record.adopted : -1;
      adopted = n >= 0 && n < imageVersions.length ? n : -1;
      posterKnown = imageVersions.length;
      markPosterSaved(imageVersions.length);
      return;
    }
    let legacy = [];
    try {
      const raw = JSON.parse(localStorage.getItem(LS_IVERSIONS) || '[]');
      legacy = Array.isArray(raw) ? raw.filter(isImageVersion) : [];
    } catch {
      legacy = [];
    }
    imageVersions = legacy;
    posterKnown = 0;
    const n = Number.parseInt(localStorage.getItem(LS_ADOPTED) || '', 10);
    adopted = n >= 1 && n <= imageVersions.length ? n - 1 : -1;
    if (legacy.length > 0) {
      try {
        await saveImageVersions();
        localStorage.removeItem(LS_IVERSIONS);
        localStorage.removeItem(LS_ADOPTED);
      } catch {
        // The versions stay in localStorage and the member was told.
      }
    } else {
      markPosterSaved(0);
    }
  }

  // Poster versions carry the PNG and the raw picture (1 to 2 MB each), far
  // beyond the localStorage quota, so they live in IndexedDB next to the
  // brand profile, under their own key. Writes are queued; the page marks
  // data-poster-saved on <html> with the count the storage holds, once the
  // transaction has committed (tests wait on it).
  const IDB_POSTER_KEY = 'posterVersions';
  const markPosterSaved = (n, adoptedNow = adopted) => {
    document.documentElement.dataset.posterSaved = String(n);
    document.documentElement.dataset.posterAdopted = String(adoptedNow + 1);
  };
  let posterChain = Promise.resolve();
  // How many leading versions of this page's chain storage held when it last
  // read or wrote. Only the versions after that are this page's to add.
  let posterKnown = 0;
  // A new session starts a new chain on purpose; its first save replaces the
  // stored chain instead of joining it.
  let posterFresh = false;
  // Appends this page's new versions to the history storage holds right now,
  // inside one transaction, so another tab's committed versions are never
  // overwritten. `change.adopted` (optional) sets the adopted index.
  const saveImageVersions = (change = {}) => {
    const run = posterChain.then(async () => {
      if (!idb) throw new Error('no storage');
      const taken = imageVersions.length;
      const mine = structuredClone(imageVersions.slice(posterKnown));
      const known = posterKnown;
      const fresh = posterFresh;
      const wantAdopted = 'adopted' in change ? change.adopted : adopted;
      let merged = [];
      let mergedAdopted = -1;
      await new Promise((resolve, reject) => {
        const tx = idb.transaction(IDB_STORE, 'readwrite');
        const os = tx.objectStore(IDB_STORE);
        const get = os.get(IDB_POSTER_KEY);
        get.onsuccess = () => {
          const rec = get.result;
          const stored = !fresh && rec && Array.isArray(rec.versions) ? rec.versions.filter(isImageVersion) : [];
          const shift = fresh ? 0 : stored.length - known;
          const added = mine.map((v) => (Number.isInteger(v.parent) && v.parent > known ? { ...v, parent: v.parent + shift } : v));
          merged = stored.concat(added);
          const storedAdopted = !fresh && rec && Number.isInteger(rec.adopted) ? rec.adopted : -1;
          const a = 'adopted' in change ? wantAdopted : fresh ? wantAdopted : storedAdopted;
          mergedAdopted = a >= 0 && a < merged.length ? a : -1;
          os.put({ versions: merged, adopted: mergedAdopted }, IDB_POSTER_KEY);
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
      });
      // Committed: this page now shows what storage holds, plus anything
      // added while the write ran.
      const shiftNow = merged.length - mine.length - known;
      imageVersions = merged.concat(imageVersions.slice(taken));
      if (iselected >= known) iselected += shiftNow;
      adopted = mergedAdopted;
      posterKnown = merged.length;
      posterFresh = false;
      markPosterSaved(merged.length, adopted);
      if (shiftNow !== 0 && !posterBox.hidden) renderIVersions();
    });
    posterChain = run.catch(() => {});
    run.catch(() => {
      $('assets-state').textContent = t('storeFailed');
      showStatus(t('posterNotKept'), { error: true });
    });
    return run;
  };

  // The API wants the previous version whole on a revision.
  const versionForWire = (v) => ({
    picture: v.picture,
    copy: v.copy,
    approved_hash: v.approved_hash,
    format: v.format,
    layout: v.layout,
    ...(v.template ? { template: v.template, template_version: v.template_version } : {}),
    text_mode: v.text_mode,
    comment: v.comment,
    parent: v.parent,
    // Which picture prompt drew this version's picture — the service echoes it
    // back on a recompose and the next zone sets it on picture revisions.
    ...(v.picture_prompt_version ? { picture_prompt_version: v.picture_prompt_version } : {}),
    // The recorded check of this picture; a recompose echoes it back.
    ...(v.check ? { check: v.check } : {}),
    // The change menu this version carried (IM-17); echoed for the round-trip.
    ...(v.suggestions ? { suggestions: v.suggestions } : {}),
  });

  const EDIT_FIELDS = ['e-headline', 'e-sub', 'e-points', 'e-body', 'e-cta'];

  function renderIVersions() {
    const nav = $('iversions');
    nav.replaceChildren();
    imageVersions.forEach((v, i) => {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'version-tab';
      tab.textContent = `v${i + 1}${i === adopted ? ` (${t('adoptedTag')})` : ''}`;
      if (v.comment) tab.title = v.comment;
      if (i === iselected) {
        tab.classList.add('selected');
        tab.setAttribute('aria-current', 'true');
      }
      tab.addEventListener('click', () => showImageVersion(i));
      nav.append(tab);
    });
  }

  function mismatchLine(check) {
    if (!check || check.status !== 'mismatch' || !Array.isArray(check.findings)) return '';
    const parts = [];
    for (const f of check.findings) {
      for (const x of f.extra || []) parts.push(`${t('checkExtra')} ${x}`);
      for (const x of f.missing || []) parts.push(`${t('checkMissing')} ${x}`);
      for (const x of f.count_issues || []) parts.push(`${t('checkCount')} ${x}`);
    }
    return parts.length ? t('posterCheck') + parts.join(', ') : '';
  }

  // The page and the service speak in codes (`too_many:points`); a member
  // reads plain words. Unknown codes are left out rather than shown raw.
  const ZONE_KEYS = { headline: 'zoneHeadline', sub: 'zoneSub', points: 'zonePoints', benefits: 'zonePoints', body: 'zoneBody', cta: 'zoneCta', 'shop-name': 'zoneShopName' };
  function plainNotes(gaps, flags) {
    const out = [];
    for (const g of Array.isArray(gaps) ? gaps : []) {
      if (g === 'logo') out.push(t('noteNoLogo'));
      else if (g === 'shop_name') out.push(t('noteNoName'));
      else if (g === 'join_link') out.push(t('noteNoJoin'));
      else if (g === 'photos') out.push(t('noteNoPhotos'));
      else if (g === 'product') out.push(t('noteNoProduct'));
    }
    for (const f of Array.isArray(flags) ? flags : []) {
      const [kind, zone] = String(f).split(':');
      const key = { too_many: 'noteTooMany', too_long: 'noteTooLong', cut: 'noteCut' }[kind];
      if (key) out.push(fmt(key, { zone: t(ZONE_KEYS[zone] ?? 'zoneOther') }));
    }
    return out;
  }

  function showImageVersion(i) {
    iselected = i;
    renderIVersions();
    const v = imageVersions[i];
    const bytes = Uint8Array.from(atob(v.png), (c) => c.charCodeAt(0));
    if (posterUrl) URL.revokeObjectURL(posterUrl);
    posterUrl = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
    posterImg.src = posterUrl;
    posterImg.alt = draftAsMarkdown(v.copy);
    $('poster-version').textContent = `v${i + 1} · ${v.format}`;
    const notes = plainNotes(v.gaps, v.flags);
    if (notes.length) {
      posterGaps.hidden = false;
      posterGaps.textContent = t('posterGaps') + notes.join('; ');
    } else {
      posterGaps.hidden = true;
    }
    // One plain line for a mismatch that remains after the one
    // self-correction; it never blocks anything.
    const checkLine = mismatchLine(v.check);
    posterCheck.hidden = checkLine === '';
    posterCheck.textContent = checkLine;
    $('e-headline').value = v.copy.headline;
    $('e-sub').value = v.copy.sub;
    $('e-points').value = v.copy.selling_points.join('\n');
    $('e-body').value = v.copy.body;
    $('e-cta').value = v.copy.cta;
    // In model mode the text is drawn into the picture itself, so code
    // cannot edit it — only the format can be recomposed.
    const modelMode = v.text_mode === 'model';
    for (const id of EDIT_FIELDS) $(id).disabled = modelMode;
    $('model-text-hint').hidden = !modelMode;
    eFormat.value = v.format;
    eTemplate.value = v.template || 'full-bleed-bottom-band';
    // The change menu (IM-17): three numbered one-variable changes beside
    // the free-text comment. Picking one fills the comment and revises.
    const sugBox = $('pic-suggestions');
    sugBox.replaceChildren();
    const SUGGEST_LABEL = { composition: 'suggestComposition', light: 'suggestLight', mood: 'suggestMood' };
    for (const [n, sug] of (Array.isArray(v.suggestions) ? v.suggestions : []).entries()) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'suggest-btn';
      b.textContent = `${n + 1}. ${t(SUGGEST_LABEL[sug.id] ?? 'suggestComposition')}`;
      b.addEventListener('click', () => {
        picComment.value = sug.comment;
        pictureReviseBtn.click();
      });
      sugBox.append(b);
    }
    posterBox.hidden = false;
  }

  function readEditDraft() {
    const points = $('e-points')
      .value.split('\n')
      .map((s) => s.trim())
      .filter((s) => s !== '');
    const copy = {
      headline: $('e-headline').value.trim(),
      sub: $('e-sub').value.trim(),
      body: $('e-body').value.trim(),
      selling_points: points,
      cta: $('e-cta').value.trim(),
    };
    if (!copy.headline || !copy.sub || !copy.body || !copy.cta) return null;
    if (points.length < 3 || points.length > 6) return null;
    return copy;
  }

  function addImageVersion(result, meta) {
    imageVersions.push({
      png: result.png,
      picture: result.picture,
      width: result.width,
      height: result.height,
      gaps: Array.isArray(result.gaps) ? result.gaps : [],
      copy: meta.copy,
      approved_hash: meta.approved_hash,
      format: result.format,
      layout: result.layout,
      ...(result.template ? { template: result.template, template_version: result.template_version } : {}),
      flags: Array.isArray(result.flags) ? result.flags : [],
      text_mode: meta.text_mode,
      comment: meta.comment,
      parent: meta.parent,
      ...(result.picture_prompt_version ? { picture_prompt_version: result.picture_prompt_version } : {}),
      ...(result.check ? { check: result.check } : {}),
      ...(Array.isArray(result.suggestions) ? { suggestions: result.suggestions } : {}),
    });
    iselected = imageVersions.length - 1;
    const saved = saveImageVersions();
    showImageVersion(iselected);
    posterBox.scrollIntoView({ block: 'nearest' });
    return saved;
  }

  const setImageBusy = (on) => {
    imageBtn.disabled = on;
    adoptBtn.disabled = on;
    recomposeBtn.disabled = on;
    pictureReviseBtn.disabled = on;
  };

  imageBtn.addEventListener('click', async () => {
    if (busy) return;
    if (approved < 0 || approved >= versions.length) {
      showStatus(t('needApprove'), { error: true });
      return;
    }
    const auth = providerAuth();
    if (!auth) return;
    const draft = versions[approved].draft;
    let approved_hash;
    try {
      approved_hash = await approvedHash(draft);
    } catch {
      showStatus(t('errInternal'), { error: true });
      return;
    }
    const brand = await jobBrand(true, 'image', briefInput.value.trim());
    if (!brand) return;
    const payload = {
      copy: draft,
      approved_hash,
      brief: briefInput.value.trim() || undefined,
      brand_text: brandText(),
      provider: auth.provider,
      text_mode: textModeSelect.value,
      format: formatSelect.value,
      ...brand,
      ...(selectedTemplate ? { template: selectedTemplate } : {}),
    };
    setBusy(true);
    setImageBusy(true);
    showStatus(t('drawing'));
    try {
      const job = await submitImageJob(payload, auth);
      if (job.status === 'done' && job.result) {
        addImageVersion(job.result, {
          copy: draft,
          approved_hash,
          text_mode: textModeSelect.value,
          comment: null,
          parent: null,
        });
        setStage('image');
        hideStatus();
      } else {
        showStatus(codeMessage(job?.error?.code), { error: true });
      }
    } catch {
      showStatus(t('errNetwork'), { error: true });
    } finally {
      setBusy(false);
      setImageBusy(false);
    }
  });

  // Text/layout revision: recompose on the version's stored picture bytes —
  // zero model calls, so the request carries no key.
  recomposeBtn.addEventListener('click', async () => {
    if (busy || iselected < 0) return;
    const v = imageVersions[iselected];
    const copy = v.text_mode === 'model' ? v.copy : readEditDraft();
    if (!copy) {
      showStatus(t('errInvalidRequest'), { error: true });
      return;
    }
    let approved_hash;
    try {
      approved_hash = await approvedHash(copy);
    } catch {
      showStatus(t('errInternal'), { error: true });
      return;
    }
    const brand = await jobBrand(true, 'image', briefInput.value.trim());
    if (!brand) return;
    const payload = {
      copy,
      approved_hash,
      brief: briefInput.value.trim() || undefined,
      brand_text: brandText(),
      provider: providerSelect.value,
      format: eFormat.value,
      template: eTemplate.value,
      previous: versionForWire(v),
      ...brand,
    };
    // A new template or format draws a new picture, so it needs the key.
    const switching = eFormat.value !== v.format || eTemplate.value !== (v.template || 'full-bleed-bottom-band');
    const auth = switching ? providerAuth() : null;
    if (switching && !auth) return;
    if (switching) payload.provider = auth.provider;
    const parent = iselected + 1;
    setBusy(true);
    setImageBusy(true);
    showStatus(t(switching ? 'drawing' : 'recomposing'));
    try {
      const job = await submitImageJob(payload, auth);
      if (job.status === 'done' && job.result) {
        addImageVersion(job.result, { copy, approved_hash, text_mode: v.text_mode, comment: null, parent });
        setStage('image');
        hideStatus();
      } else {
        showStatus(codeMessage(job?.error?.code), { error: true });
      }
    } catch {
      showStatus(t('errNetwork'), { error: true });
    } finally {
      setBusy(false);
      setImageBusy(false);
    }
  });

  // Picture revision: the comment and the previous picture go to the
  // provider's edit route; the copy, logo and layout are reused unchanged.
  pictureReviseBtn.addEventListener('click', async () => {
    if (busy || iselected < 0) return;
    const comment = picComment.value.trim();
    if (!comment) {
      showStatus(t('needComment'), { error: true });
      return;
    }
    const auth = providerAuth();
    if (!auth) return;
    const v = imageVersions[iselected];
    const brand = await jobBrand(true, 'image', briefInput.value.trim());
    if (!brand) return;
    const payload = {
      copy: v.copy,
      approved_hash: v.approved_hash,
      brief: briefInput.value.trim() || undefined,
      brand_text: brandText(),
      provider: auth.provider,
      format: v.format,
      previous: versionForWire(v),
      comment,
      ...brand,
    };
    const parent = iselected + 1;
    setBusy(true);
    setImageBusy(true);
    showStatus(t('drawing'));
    try {
      const job = await submitImageJob(payload, auth);
      if (job.status === 'done' && job.result) {
        addImageVersion(job.result, {
          copy: v.copy,
          approved_hash: v.approved_hash,
          text_mode: v.text_mode,
          comment,
          parent,
        });
        picComment.value = '';
        setStage('image');
        hideStatus();
      } else {
        showStatus(codeMessage(job?.error?.code), { error: true });
      }
    } catch {
      showStatus(t('errNetwork'), { error: true });
    } finally {
      setBusy(false);
      setImageBusy(false);
    }
  });

  // Adopt: the member marks a version as final and the page downloads its
  // PNG. Browser-side — no model call, no API call.
  adoptBtn.addEventListener('click', () => {
    if (iselected < 0) return;
    adopted = iselected;
    void saveImageVersions({ adopted }).catch(() => {});
    renderIVersions();
    const v = imageVersions[adopted];
    const a = document.createElement('a');
    a.href = posterUrl;
    a.download = `poster-v${adopted + 1}-${v.format}.png`;
    a.click();
    setStage('adopted');
    hideStatus();
  });

  void start();
})();
