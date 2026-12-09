// The setup checklist (agentfleet-team/fisheraiagent issue 177): what a member
// prepares so posters come out good, in plain words. One versioned data file,
// shared by every member; it holds no tenant data. A change to any wording or
// to the item list gets a new version id, so a note about "what the guide
// said" can name the version it meant.
//
// Each item has a stable id (the code in setup-guide.js decides from the saved
// brand profile whether it is done), the kinds of job it improves (the code
// uses this to pick the next step), a one-line plain reason, and the how-to
// lines shown while it is the next step. Wording is in English and Traditional
// Chinese.
//
// The guidance text comes from the setup assets the project already defined and
// does not restate them in new words: the brand voice keys (SU-01), the
// starter asset list (SU-02), the fact-from-photo method (SU-03), the
// reference-photo spec (IM-14) and the photo fact file (IM-15). See
// src/poster/README.md for the row ids.
//
// A classic script with no DOM access (the tests load it under node). It
// exposes one global, SetupChecklist.
(function (root) {
  root.SetupChecklist = {
    version: 'setup-checklist-v3',
    // The first three things a new member adds; the welcome names them.
    welcome: ['story', 'products', 'photos'],
    items: [
      {
        id: 'story',
        affects: ['copy'],
        title: { en: 'Your brand story', zh: '你的品牌故事' },
        reason: {
          en: 'The words on the poster sound like you, not like anyone.',
          zh: '海報上的字會像你自己說的話，而不是千篇一律。',
        },
        // The brand voice keys (SU-01): value_proposition, voice, style.
        keys: ['value_proposition', 'voice', 'style'],
        how: {
          en: [
            'In Settings, write a few lines in "Brand text". Cover three things:',
            'What you promise: why a customer should pick you.',
            'How you sound: for example warm, plain, playful.',
            'How it looks: the feel of your pictures and colours.',
          ],
          zh: [
            '在「設定」的品牌文字裡寫幾行，說清楚三件事：',
            '你的承諾：客人為什麼要選你。',
            '你的說話方式：例如溫暖、直白、活潑。',
            '你的視覺感覺：圖片與顏色給人的印象。',
          ],
        },
      },
      {
        id: 'products',
        affects: ['copy'],
        title: { en: 'A product and what comes with it', zh: '一項產品與它的內容' },
        reason: {
          en: 'The poster names your real product and only what it really includes.',
          zh: '海報會寫出你真正的產品，只寫它真的有的內容。',
        },
        // The photo fact file (IM-15): one contents list per product.
        how: {
          en: ['Add one product and list what it contains, one item per line. Add more products later.'],
          zh: ['新增一項產品，並逐行寫出它包含的內容。其他產品之後再加。'],
        },
      },
      {
        id: 'photos',
        affects: ['image'],
        title: { en: 'A photo of each product', zh: '每項產品的照片' },
        reason: {
          en: 'The picture can show your product as it really looks.',
          zh: '圖片才能畫出你的產品真正的樣子。',
        },
        // The reference-photo spec (IM-14).
        how: {
          en: [
            'Add a photo and say which product it shows. A good photo:',
            'is at least 1024 by 1024 pixels;',
            'is saved in the standard sRGB colour setting (most phones and cameras use it already);',
            'shows one product only;',
            'has the same kind of light as your other photos;',
            'is taken from the same angle as your other photos: all at 45 degrees (slightly from above), or all straight from above;',
            'has no logo, no words and no call to action, such as "buy now", a price offer or a QR code.',
          ],
          zh: [
            '加入照片，並選擇它是哪項產品。好照片的條件：',
            '至少 1024 × 1024 像素；',
            '色彩設定存成標準的 sRGB（多數手機和相機本來就是這個設定）；',
            '一張只拍一項產品；',
            '光線和你的其他照片一致；',
            '拍攝角度和其他照片一致：全部用 45 度角（稍微從上往下拍），或全部從正上方拍；',
            '照片上沒有標誌、沒有文字，也沒有行動呼籲，例如「立即購買」、優惠價格或 QR code。',
          ],
        },
      },
      {
        id: 'descriptions',
        affects: ['image'],
        title: { en: 'A description for every photo', zh: '每張照片的說明' },
        reason: {
          en: 'Photos with descriptions keep the poster showing your real product.',
          zh: '有說明的照片，能讓海報畫出你真正的產品。',
        },
        // The fact-from-photo method (SU-03) and the photo fact file (IM-15).
        how: {
          en: [
            'Look at the photo first. Then write what it shows. Never write it from memory or from a general idea of the product.',
            'One wrong word can make the poster ignore the photo, so write only what you can see.',
          ],
          zh: [
            '先看照片，再寫照片裡看到的內容。不要憑記憶，也不要憑對這類產品的一般想像來寫。',
            '一個寫錯的字，就可能讓海報不照這張照片畫，所以只寫你看得到的。',
          ],
        },
      },
      {
        id: 'logo',
        affects: ['image'],
        title: { en: 'Your logo', zh: '你的標誌' },
        reason: {
          en: 'Your posters carry your mark, placed the same way every time.',
          zh: '每張海報都會放上你的標誌，位置一致。',
        },
        // The starter asset list (SU-02): logo variants.
        how: {
          en: ['Add your logo as a picture with a clear (transparent) background. If you have a light and a dark version, keep both ready.'],
          zh: ['加入背景透明的標誌圖檔。如果有淺色版和深色版，兩個都先準備好。'],
        },
      },
      {
        id: 'audience',
        affects: ['copy'],
        title: { en: 'Who your customers are', zh: '你的客人是誰' },
        reason: {
          en: 'The poster speaks to what your customers care about.',
          zh: '海報會對準客人在意的事來說。',
        },
        how: {
          en: ['Add one group of customers, what they care about and what worries them.'],
          zh: ['新增一群客人，寫下他們在意什麼、擔心什麼。'],
        },
      },
      {
        id: 'position',
        affects: ['copy'],
        title: { en: 'The one word for your brand', zh: '你想讓客人記住的那個詞' },
        reason: {
          en: 'Every poster leads with the one idea you want customers to remember.',
          zh: '每張海報都會圍繞你想讓客人記住的那個詞來寫。',
        },
        how: {
          en: [
            'Pick one word or short phrase you want customers to link to you, for example "reliable". One only: a brand that claims many things is remembered for none.',
            'Add what customers call your kind of business, in their words.',
            'Add where you stand among the alternatives you name, only if you can say it and have a fact for it.',
            'Add a fact that backs your word, such as an award or a number, only if you have one. Without it, posters name your kind of business and never claim to be first or best.',
            'Add three or four things your business is not, or ideas you will not claim, separated by commas, so posters leave them out.',
            'Add what customers compare you with, then three to five alternatives that customers really name. Posters never name them.',
            'Add your address, opening hours and how to order, and any phrase or mark customers already know you by. Posters reuse one or two of them.',
          ],
          zh: [
            '選一個詞或一句短語，是你希望客人一想到你就想到的，例如「可靠」。只選一個：什麼都想主打的品牌，最後什麼都沒被記住。',
            '寫下客人怎麼稱呼你這一類的品牌或生意，用客人的說法。',
            '如果你說得出自己在所列同類之中的位置，而且有事實可以支持，再寫下來。',
            '如果有，再加一個能支持這個詞的事實，例如獎項或數字。沒有的話，海報只會寫出你是哪一類的品牌或生意，不會說自己是第一或最好。',
            '寫下你不想主打的說法，用逗號分隔，海報就會避開它們。',
            '寫下客人拿你和什麼比較，再寫三到五個客人會提到的替代選擇，只寫你真的聽客人說過的；海報不會點名它們。',
            '如果客人要找到你、買到你，寫下地址、營業時間和訂購方式，以及客人已經認得你的口號或記號；海報會用上一兩個。',
          ],
        },
      },
      {
        id: 'colours',
        affects: ['image'],
        title: { en: 'Your brand colours', zh: '你的品牌色' },
        reason: {
          en: 'The picture uses your colours, not random ones.',
          zh: '圖片會用你的顏色，而不是隨機的顏色。',
        },
        how: {
          en: ['Add up to three colours: one main colour, one light tint and one accent.'],
          zh: ['加入至多三個顏色：一個主色、一個淺色、一個強調色。'],
        },
      },
    ],
    // The two questions asked once the one word is set. A "no" shows a plain
    // suggestion; it never blocks a poster and never removes the word.
    gates: [
      {
        id: 'wanted',
        question: { en: 'Do customers already want this word from a business like yours?', zh: '客人會想從你這一類的品牌或生意得到這個詞嗎？' },
        suggestion: {
          en: 'A word nobody is looking for will not bring people in. Ask a few customers what they come for, then pick the word they say.',
          zh: '沒人在找的詞，帶不來客人。先問幾位客人為什麼來，再選他們說的那個詞。',
        },
      },
      {
        id: 'delivered',
        question: { en: 'Can you deliver this word every time a customer comes?', zh: '客人每次來，你都做得到這個詞嗎？' },
        suggestion: {
          en: 'Promise only what you can keep every day. Pick a word you can deliver today, or fix the business first and keep this word for later.',
          zh: '只承諾你天天做得到的事。先選一個你現在就做得到的詞，或先把生意調整好，這個詞留到之後。',
        },
      },
    ],
    // The starter asset list (SU-02), the part the page cannot yet check.
    // Shown as a plain list of good things to gather; none of it is counted.
    later: [
      {
        id: 'style-photos',
        text: {
          en: 'Photos that show your place and your past posters: the inside, the entrance or workspace, posters you liked. Add them as photos with no product chosen, and describe each one.',
          zh: '能呈現你的場所與過去海報的照片：工作場所內部、入口或工作區、你滿意的舊海報。加入時不選產品，並為每張寫說明。',
        },
      },
      {
        id: 'contact-code',
        text: {
          en: 'The code or link people use to reach you (a QR code, a chat link). Keep it as a picture file ready for later.',
          zh: '客人聯絡你的方式（QR 碼或聊天連結）。先存成圖檔備用。',
        },
      },
      {
        id: 'side-items',
        text: {
          en: 'Anything that goes with your products, such as packaging or extras. Photograph it the same way as your products.',
          zh: '搭配產品的其他東西，例如包裝或附加品。拍法和產品照片一致。',
        },
      },
    ],
  };
})(globalThis);
