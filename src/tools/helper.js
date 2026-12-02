export function genScramble(event = '3x3') {
  const moves = ['R', 'L', 'U', 'D', 'F', 'B'];
  const fto_moves = ['R', 'L', 'U', 'D', 'F', 'B', 'BR', 'BL'];
  const tail = ['', '2', "'"];
  const fto_tail = ['', "'"];
  let length = 22;
  let result = '';
  let preLetterIndex = -1;
  let prePreLetterIndex = -2;
  switch (event) {
    case '3x3':
    case '3x3oh':
      for (let i = 0; i < length; i++) {
        let curIndex =
          preLetterIndex === -1
            ? Math.floor(Math.random() * 6)
            : (preLetterIndex + Math.floor(Math.random() * 5) + 1) % 6;

        if (
          preLetterIndex >= 0 &&
          prePreLetterIndex >= 0 &&
          ((preLetterIndex / 2) | 0) == ((prePreLetterIndex / 2) | 0)
        ) {
          while (((preLetterIndex / 2) | 0) == ((curIndex / 2) | 0)) {
            curIndex = Math.floor(Math.random() * 6);
          }
        }
        prePreLetterIndex = preLetterIndex;
        preLetterIndex = curIndex;
        let curTail = Math.floor(Math.random() * 3);
        result += moves[curIndex] + tail[curTail] + ' ';
      }
      return result;
    case 'mega':
      for (let i = 0; i < 7; i++) {
        for (let j = 0; j < 10; j++) {
          result += Math.random() > 0.5 ? '+' : '-';
          result += j % 2 ? ' ' : '';
        }
        result += Math.random() > 0.5 ? '$\n' : 'O\n';
      }
      return result;
    case '3x3bf':
      for (let i = 0; i < length; i++) {
        let curIndex =
          preLetterIndex === -1
            ? Math.floor(Math.random() * 6)
            : (preLetterIndex + Math.floor(Math.random() * 5) + 1) % 6;

        if (
          preLetterIndex >= 0 &&
          prePreLetterIndex >= 0 &&
          ((preLetterIndex / 2) | 0) == ((prePreLetterIndex / 2) | 0)
        ) {
          while (((preLetterIndex / 2) | 0) == ((curIndex / 2) | 0)) {
            curIndex = Math.floor(Math.random() * 6);
          }
        }
        prePreLetterIndex = preLetterIndex;
        preLetterIndex = curIndex;
        let curTail = Math.floor(Math.random() * 3);
        result +=
          i < length - 2
            ? moves[curIndex] + tail[curTail] + ' '
            : moves[curIndex] + 'w' + tail[curTail] + ' ';
      }
      return result;
    case 'fto':
      for (let i = 0; i < 24; i++) {
        let curIndex =
          preLetterIndex === -1
            ? Math.floor(Math.random() * 8)
            : (preLetterIndex + Math.floor(Math.random() * 5) + 1) % 8;

        if (
          preLetterIndex >= 0 &&
          prePreLetterIndex >= 0 &&
          ((preLetterIndex / 2) | 0) == ((prePreLetterIndex / 2) | 0)
        ) {
          while (((preLetterIndex / 2) | 0) == ((curIndex / 2) | 0)) {
            curIndex = Math.floor(Math.random() * 8);
          }
        }
        prePreLetterIndex = preLetterIndex;
        preLetterIndex = curIndex;
        let curTail = Math.floor(Math.random() * 2);
        result += fto_moves[curIndex] + fto_tail[curTail] + ' ';
      }
      return result;
    default:
      return 'Unexpected Error';
  }
}

export function formatEventName(event) {
  switch (event) {
    case 'mega':
      return 'Megaminx';
    case '3x3':
      return '3x3';
    case '3x3bf':
      return '3x3 BF';
    case '3x3oh':
      return '3x3 OH';
    case 'fto':
      return 'FTO';
  }
}
