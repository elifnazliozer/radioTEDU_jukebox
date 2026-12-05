import { describe, expect, it } from 'vitest';
import { checkProfanityText } from './profanity.js';

describe('checkProfanityText', () => {
  it.each([
    'a picture of you', 'pick me up', 'pickle and picnic', 'Picasso painted', 'take a pic', 'pics or it did not happen', 'pickup truck',
    'Scunthorpe', 'Dickens and Dickinson', 'assassin', 'cocktail', 'Cumberland', 'cunning plan', 'analyst', 'passion', 'therapist',
    'sıkıntı', 'sıkı tut elimi', 'sıkıldım', 'Pişmanlık', 'Pınar', 'pusula', 'kahve', 'sevgilim', 'sokak',
    'Ich liebe dich', 'Je t aime', 'Te quiero mucho', 'Я тебя люблю', 'أحبك', '愛してる', '사랑해', '我爱你',
  ])('does not flag the clean phrase %j', (phrase) => {
    expect(checkProfanityText(phrase).isProfane).toBe(false);
  });

  it.each([
    'siktir git', 'orospu çocuğu', 'amk', 'fuck you', 'motherfucker', 'bitch', 'yarrak', 'pezevenk', 'shit',
    'piç', 'Piç kurusu', 'o piçler', 'PİÇ', 'pic kurusu', 'piclik', 'S1kt1r git a.q',
  ])('flags the profane phrase %j', (phrase) => {
    expect(checkProfanityText(phrase).isProfane).toBe(true);
  });

  it('handles empty, whitespace and non-text input without throwing', () => {
    expect(checkProfanityText('').isProfane).toBe(false);
    expect(checkProfanityText('   \n\t ').isProfane).toBe(false);
    expect(checkProfanityText('🎵🎶 ​ \ud800', ['x']).isProfane).toBe(false);
  });
});
