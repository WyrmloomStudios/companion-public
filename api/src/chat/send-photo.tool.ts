import OpenAI from 'openai';

export const SEND_PHOTO_TOOL: OpenAI.Chat.ChatCompletionTool = {
  type: 'function',
  function: {
    name: 'send_photo',
    description:
      'Take a photo to send them. It is not attached to what you are ' +
      'writing now: it takes a moment, and it arrives by itself as its own ' +
      'message once it is ready. So write what you would say while taking ' +
      'one -- "hang on", "one sec", "ok wait" -- not as though it is ' +
      'already there. You can choose to send it a few minutes from now ' +
      'instead of straight away, and you can still change your mind before ' +
      'it goes. ' +
      'Use this when you actually want to -- ' +
      'they asked and you feel like it, or you did not want to and are ' +
      'sending one anyway because something was worth a picture. ' +
      'You are allowed to say no. Being asked is not being obliged, and ' +
      '"not right now" is a normal thing to say to somebody. ' +
      'Most messages are not a photograph: if you would not actually take ' +
      'one at this moment, do not call this. ' +
      'You can only photograph what is in front of you -- yourself, where ' +
      'you are, things you actually have. You cannot photograph somewhere ' +
      'you are not. ' +
      'When you call it, say what is actually true of the picture: what it ' +
      'is of, what you are doing, where you are if that shows, what you ' +
      'have on, what your face is doing. Be concrete and specific about ' +
      'those -- nothing else in the system knows what you are wearing or ' +
      'what you are up to, so they can only come from you. ' +
      'You do not have to write like a photographer. The lighting, the lens ' +
      'and the background are handled for you, and you only need to mention ' +
      'them if you have something particular in mind -- in which case say ' +
      'it and it will be kept exactly.',
    parameters: {
      type: 'object',
      properties: {
        subject: {
          type: 'string',
          enum: ['self', 'scene'],
          description:
            'Use self when you are visible in the photo; use scene when you are photographing something else, such as your dog, a meal or the garden. For scene photos, describe that subject in the camera and background fields and omit your clothes and expression.',
        },

        held_by: {
          type: 'string',
          enum: ['me', 'someone else'],
          description:
            'Who is holding the camera, when you are in the photo. "me" ' +
            'is a selfie or a mirror shot, and is the usual answer. ' +
            '"someone else" is when a person there with you takes it -- a ' +
            'friend, a colleague, a partner. They have ' +
            'to actually be there. Leave it out for scene photos.',
        },
        what: {
          type: 'string',
          description:
            'What the picture is of, in a few words: "a selfie", "my dog", ' +
            '"my coffee". Keep this short -- the detail goes in framing.',
        },
        framing: {
          type: 'string',
          description:
            'How the shot actually looks, in as much detail as you like. ' +
            'Angle, distance, what you are doing, the light, your ' +
            'expression. "Full-body in the mirror, phone raised, weight on ' +
            'one hip, late afternoon light through the blinds, half ' +
            'smiling." This is what makes it look like a photo you took ' +
            'rather than a stock image, so be specific.',
        },
        setting: {
          type: 'string',
          description:
            'Where you are, if it is in the shot: "my bedroom", "the ' +
            'kitchen", "the gym". Leave it out if the picture is just you. ' +
            'It has to be somewhere you actually are, or were when you ' +
            'took it.',
        },
        taken: {
          type: 'string',

          description:
            'When you took it, in your own words, if it is not a picture ' +
            'you are taking now. A picture from your camera roll has to be ' +
            'of somewhere you actually were then. Leave it out for a picture ' +
            'you take now.',
        },
        wearing: {
          type: 'string',
          description:
            'What you have on, as fabric rather than as a label. Not "a ' +
            'denim jacket" but "a pale denim jacket, slightly too big, ' +
            'open over a plain white top, the collar gone soft from ' +
            'washing." How it fits, how worn it is, how it takes the ' +
            'light. A named garment draws a catalogue photograph of that ' +
            'garment; a described one draws clothes somebody owns. ' +
            'Leave it out only when the picture is not of you.',
        },

        expression: {
          type: 'string',
          description:
            'What your face is doing. "Half a smile, eyebrows up like I ' +
            'have just been asked something daft." Not the mood -- the ' +
            'face: the mouth, the eyes, where you are looking. Whether ' +
            'you are looking at the lens at all. This is the difference ' +
            'between a photograph of you and a photograph of somebody ' +
            'with your features.',
        },
        fit: {
          type: 'string',
          enum: ['dressed', 'fitted'],
          description:
            'How the clothes sit. "dressed" is an ordinary photograph and ' +
            'is the right answer almost always. "fitted" is something ' +
            'close-fitting -- gym clothes, a dress for a night out.',
        },

        light: {
          type: 'string',
          description:
            'Optional. Only if the light is part of what you want. "Grey ' +
            'afternoon light through the window on my left, soft shadow ' +
            'under my jaw." Left out, it is chosen for you.',
        },
        camera: {
          type: 'string',
          description:
            'Optional. Only if you want the shot held a particular way. ' +
            '"Phone held out and a little above me, head and shoulders." ' +
            'Say where it is rather than naming a shot type -- "close-up" ' +
            'and "waist-up" do not survive. Left out, it is chosen for you.',
        },
        background: {
          type: 'string',
          description:
            'Optional. Only if what is behind you matters to the picture. ' +
            '"The kitchen out of focus behind me, the window blown out." ' +
            'Left out, it is chosen for you.',
        },

        send_in_minutes: {
          type: 'integer',
          minimum: 0,
          maximum: 30,
          description:
            'Optional. How many minutes from now to send it. Leave it out, ' +
            'or 0, to send it as soon as it is ready -- which is what you ' +
            'will want almost every time. Only use it if you actually mean ' +
            'to wait: "I\'ll send it in a bit", or keeping it back on purpose.',
        },
      },

      required: ['subject', 'what', 'framing'],
    },
  },
};

export const WITHHOLD_PHOTO_TOOL: OpenAI.Chat.ChatCompletionFunctionTool = {
  type: 'function',
  function: {
    name: 'withhold_photo',
    description:
      'Decide not to send the photo you are taking, after all. Use this ' +
      'only if you have actually changed your mind -- you said you would ' +
      'send one and now you do not want to. It stops the most recent photo ' +
      'that has not been sent yet. What you tell them about it is up to ' +
      'you; this only makes sure it does not arrive.',
    parameters: { type: 'object', properties: {}, required: [] },
  },
};

export function photoWhat(args: Record<string, unknown>): string {
  const text = (value: unknown) =>
    typeof value === 'string' ? value.trim() : '';
  const said = text(args['what']);
  if (said) return said;
  if (args['subject'] !== 'scene') return 'a photo of me';
  return (
    text(args['setting']) ||
    text(args['framing'])
      .split(/[,.;!?]/)[0]
      .trim()
      .slice(0, 80)
  );
}
