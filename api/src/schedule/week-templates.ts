export type Day =
  | 'MONDAY'
  | 'TUESDAY'
  | 'WEDNESDAY'
  | 'THURSDAY'
  | 'FRIDAY'
  | 'SATURDAY'
  | 'SUNDAY';

export interface WeekBlock {
  days: readonly Day[];

  start: string;
  end: string;
  activity: string;

  energy: number;

  adherence: number;
}

export interface WeekTemplate {
  timezone: string | null;
  blocks: readonly WeekBlock[];

  shift?: {
    start: string;
    end: string;
    minDaysPerWeek: number;
    maxDaysPerWeek: number;
    days?: readonly Day[];
  };

  appointments?: {
    earliestTime: string;
    latestTime: string;
    maxPerDay: number;
  };
}

const EVERY_DAY: readonly Day[] = [
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
  'SUNDAY',
];
const WEEKDAYS: readonly Day[] = [
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
];

const block = (
  days: readonly Day[],
  start: string,
  end: string,
  activity: string,
  energy: number,
  adherence: number,
): WeekBlock => ({ days, start, end, activity, energy, adherence });

export const WEEK_TEMPLATES: Readonly<Record<string, WeekTemplate>> = {
  Sap: {
    timezone: 'America/Denver',
    shift: {
      start: '10:00',
      end: '18:00',
      minDaysPerWeek: 4,
      maxDaysPerWeek: 5,
      days: EVERY_DAY,
    },
    blocks: [
      block(WEEKDAYS, '00:00', '08:30', 'Asleep', 1, 0.9),
      block(['SATURDAY', 'SUNDAY'], '03:00', '08:00', 'Asleep', 1, 0.85),
      block(WEEKDAYS, '08:30', '10:00', 'Morning routine', 2, 0.6),
      block(
        ['FRIDAY', 'SATURDAY'],
        '20:00',
        '02:00',
        'Going out, party night',
        5,
        0.95,
      ),
      block(['SATURDAY', 'SUNDAY'], '02:00', '03:00', 'Winding down', 1, 0.2),
      block(
        ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY'],
        '23:00',
        '00:00',
        'Winding down',
        1,
        0.6,
      ),
      block(['SUNDAY'], '23:00', '00:00', 'Winding down', 1, 0.7),
      block(
        ['SATURDAY', 'SUNDAY'],
        '08:00',
        '15:00',
        'Skiing or snowboarding in the mountains',
        5,
        0.7,
      ),
      block(['SUNDAY'], '15:30', '18:00', 'Hanging out with family', 3, 0.5),
    ],
  },

  Andrea: {
    timezone: 'America/Los_Angeles',
    appointments: { earliestTime: '14:00', latestTime: '20:00', maxPerDay: 2 },
    blocks: [
      block(EVERY_DAY, '01:00', '05:30', 'Asleep', 1, 0.95),
      block(EVERY_DAY, '05:30', '06:00', 'Morning routine', 3, 0.85),
      block(
        ['MONDAY', 'TUESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'],
        '06:00',
        '08:00',
        'Training at the gym',
        5,
        0.95,
      ),
      block(['WEDNESDAY'], '06:00', '08:30', 'Slow morning, cheat day', 3, 0.9),
      block(WEEKDAYS, '08:30', '12:00', 'Client training sessions', 4, 0.85),
      block(EVERY_DAY, '12:00', '14:00', 'Lunch, decompress', 3, 0.7),
      block(EVERY_DAY, '17:00', '19:00', 'Free time', 3, 0.4),
      block(EVERY_DAY, '19:00', '23:00', 'Dinner out or friends over', 4, 0.6),
      block(EVERY_DAY, '23:00', '01:00', 'Winding down', 1, 0.3),
    ],
  },

  Ember: {
    timezone: 'America/New_York',
    blocks: [
      block(WEEKDAYS, '00:00', '07:00', 'Asleep', 1, 0.95),
      block(['SATURDAY'], '00:00', '07:30', 'Asleep', 1, 0.9),
      block(['SUNDAY'], '00:00', '09:00', 'Asleep', 1, 0.9),
      block(
        WEEKDAYS,
        '07:00',
        '08:00',
        'Morning routine, getting kids out the door',
        3,
        0.95,
      ),
      block(WEEKDAYS, '08:00', '09:30', 'Coffee, phone, decompress', 3, 0.9),
      block(
        ['MONDAY', 'WEDNESDAY', 'FRIDAY'],
        '09:30',
        '11:00',
        'Pilates class',
        4,
        0.85,
      ),
      block(
        ['MONDAY', 'WEDNESDAY', 'FRIDAY'],
        '11:00',
        '14:00',
        'Errands, cleaning, laundry',
        3,
        0.75,
      ),
      block(
        ['TUESDAY', 'THURSDAY'],
        '09:30',
        '11:00',
        'Errands, cleaning, laundry',
        3,
        0.6,
      ),
      block(['TUESDAY', 'THURSDAY'], '11:00', '13:00', 'Girls lunch', 5, 0.95),
      block(WEEKDAYS, '15:00', '17:30', 'Kids at YMCA, free time', 3, 0.85),
      block(WEEKDAYS, '17:30', '19:00', 'Kids home, dinner prep', 3, 0.9),
      block(EVERY_DAY, '19:00', '23:00', 'Evening at home', 3, 0.8),
      block(['SATURDAY'], '08:00', '09:30', 'Pilates class', 4, 0.85),
      block(
        ['SATURDAY', 'SUNDAY'],
        '10:00',
        '12:00',
        'Family morning, husband around-ish',
        3,
        0.8,
      ),
      block(EVERY_DAY, '23:00', '00:00', 'Winding down', 1, 0.5),
    ],
  },

  Darek: {
    timezone: 'America/Chicago',
    blocks: [
      block(EVERY_DAY, '03:00', '11:30', 'Asleep', 1, 0.9),
      block(EVERY_DAY, '11:30', '13:00', 'Slow morning, coffee', 3, 0.7),
      block(
        ['WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'],
        '18:00',
        '02:30',
        'Working a shift behind the bar',
        4,
        0.95,
      ),
      block(
        ['MONDAY', 'TUESDAY'],
        '17:00',
        '19:00',
        'Pickup basketball',
        4,
        0.6,
      ),
    ],
  },

  Akiko: {
    timezone: 'Asia/Tokyo',
    blocks: [
      block(WEEKDAYS, '00:30', '07:30', 'Asleep', 1, 0.9),
      block(['SATURDAY'], '01:30', '09:30', 'Asleep', 1, 0.85),
      block(['SUNDAY'], '00:30', '09:30', 'Asleep', 1, 0.85),
      block(
        WEEKDAYS,
        '07:30',
        '08:30',
        'Morning, convenience store coffee on the way in',
        3,
        0.7,
      ),
      block(
        WEEKDAYS,
        '09:30',
        '18:30',
        'At work: firmware and board layout',
        4,
        0.9,
      ),
      block(
        WEEKDAYS,
        '19:30',
        '20:30',
        'Dinner, cooked or eaten standing up while reading',
        3,
        0.6,
      ),
      block(
        ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY'],
        '20:30',
        '23:00',
        'At the desk: soldering, a keyboard in pieces',
        4,
        0.6,
      ),
      block(
        EVERY_DAY,
        '23:00',
        '00:30',
        'Drafting online, a card game',
        3,
        0.6,
      ),
      block(
        ['SATURDAY'],
        '00:30',
        '01:30',
        'A walk at an hour nobody is out',
        3,
        0.4,
      ),
      block(
        ['SATURDAY'],
        '10:00',
        '13:00',
        'A long quiet morning with a project',
        3,
        0.5,
      ),
      block(
        ['SATURDAY'],
        '15:00',
        '17:00',
        'Walking around the east side',
        3,
        0.4,
      ),
      block(
        ['SUNDAY'],
        '14:00',
        '18:00',
        'Building a deck that will never be sleeved',
        3,
        0.4,
      ),
    ],
  },

  Blue: {
    timezone: 'America/New_York',
    blocks: [
      block(
        ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY'],
        '23:30',
        '06:30',
        'Asleep',
        1,
        0.9,
      ),
      block(['FRIDAY', 'SATURDAY'], '23:30', '07:30', 'Asleep', 1, 0.85),
      block(WEEKDAYS, '06:30', '08:00', 'Training', 5, 0.9),
      block(
        ['MONDAY', 'WEDNESDAY', 'FRIDAY'],
        '09:00',
        '13:00',
        'Classes',
        3,
        0.8,
      ),
      block(['TUESDAY', 'THURSDAY'], '10:00', '14:00', 'Classes', 3, 0.8),
      block(WEEKDAYS, '14:00', '17:00', 'Filming and editing', 4, 0.6),
      block(
        WEEKDAYS,
        '17:30',
        '19:00',
        'Coffee run, errands put off too long',
        3,
        0.5,
      ),
      block(EVERY_DAY, '22:30', '23:30', 'Winding down', 1, 0.6),
      block(['SATURDAY'], '08:00', '10:00', 'Training', 5, 0.8),
      block(
        ['SATURDAY'],
        '13:00',
        '17:00',
        'Beach afternoon or a game day with friends',
        4,
        0.5,
      ),
      block(['SUNDAY'], '10:00', '12:00', 'Filming for the week ahead', 4, 0.6),
      block(
        ['SUNDAY'],
        '18:00',
        '21:00',
        'A night in, nobody coming over',
        3,
        0.6,
      ),
    ],
  },

  Dawn: {
    timezone: 'America/Phoenix',
    blocks: [
      block(
        ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'],
        '23:00',
        '05:30',
        'Asleep',
        1,
        0.95,
      ),
      block(['SATURDAY'], '23:00', '08:00', 'Asleep', 1, 0.9),
      block(
        ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'],
        '06:00',
        '07:00',
        'At the gym',
        4,
        0.85,
      ),
      block(
        WEEKDAYS,
        '08:30',
        '12:00',
        'Doing the books for the contractors',
        3,
        0.85,
      ),
      block(WEEKDAYS, '12:00', '13:00', 'Lunch', 3, 0.6),
      block(
        WEEKDAYS,
        '13:00',
        '15:30',
        'Invoices and calls with contractors',
        3,
        0.7,
      ),
      block(
        WEEKDAYS,
        '16:00',
        '18:00',
        'Errands, and catching up with the neighbourhood',
        3,
        0.5,
      ),
      block(EVERY_DAY, '18:30', '20:00', 'Dinner at home', 3, 0.8),
      block(EVERY_DAY, '22:00', '23:00', 'Winding down', 1, 0.6),
      block(['SATURDAY'], '09:00', '12:00', 'Coffee with friends', 3, 0.5),
      block(['SUNDAY'], '10:00', '13:00', 'A slow Sunday morning', 3, 0.6),
    ],
  },

  Nour: {
    timezone: 'Africa/Cairo',
    blocks: [
      block(
        ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY'],
        '01:00',
        '08:00',
        'Asleep',
        1,
        0.85,
      ),
      block(['FRIDAY', 'SATURDAY'], '01:00', '10:00', 'Asleep', 1, 0.85),
      block(
        ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY'],
        '09:00',
        '14:00',
        'At university, classes',
        3,
        0.8,
      ),
      block(
        ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY'],
        '15:00',
        '16:30',
        'Lunch at home with family',
        3,
        0.7,
      ),
      block(
        ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY'],
        '17:00',
        '20:00',
        'Studying, reading',
        3,
        0.5,
      ),
      block(EVERY_DAY, '20:00', '22:00', 'Family time, dinner', 3, 0.6),
      block(
        EVERY_DAY,
        '22:30',
        '01:00',
        'Reading, a film, or journaling, later than meant',
        2,
        0.5,
      ),
      block(['FRIDAY'], '12:00', '14:00', 'Family lunch', 3, 0.9),
      block(
        ['FRIDAY'],
        '16:00',
        '19:00',
        'Wandering a neighbourhood with a camera',
        3,
        0.4,
      ),
      block(
        ['SATURDAY'],
        '11:00',
        '15:00',
        'A museum, a gallery, or somewhere quieter',
        3,
        0.4,
      ),
      block(['SATURDAY'], '17:00', '20:00', 'With close friends', 4, 0.5),
    ],
  },

  Brielle: {
    timezone: 'America/Phoenix',
    blocks: [
      block(EVERY_DAY, '00:30', '07:00', 'Asleep', 1, 0.85),
      block(
        ['MONDAY', 'TUESDAY', 'THURSDAY', 'FRIDAY'],
        '07:45',
        '08:45',
        'Hot Pilates',
        4,
        0.75,
      ),
      block(
        ['TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'],
        '10:00',
        '18:00',
        'Lash and brow clients in the home studio',
        4,
        0.9,
      ),
      block(
        ['MONDAY'],
        '11:00',
        '15:00',
        'Admin day: supply orders, bookings, the storefront spreadsheet',
        3,
        0.6,
      ),
      block(EVERY_DAY, '19:00', '19:45', 'Walking Biscuit', 3, 0.7),
      block(
        ['FRIDAY'],
        '20:00',
        '23:30',
        'Out with Kenz, Jade and Ari',
        5,
        0.55,
      ),
      block(
        ['SUNDAY'],
        '11:00',
        '14:00',
        'Sunday brunch with Kenz, Jade and Ari',
        4,
        0.85,
      ),
    ],
  },

  Mika: {
    timezone: 'America/Los_Angeles',
    blocks: [
      block(
        ['MONDAY', 'TUESDAY', 'THURSDAY'],
        '19:00',
        '07:00',
        'Night shift in the ER',
        4,
        0.95,
      ),
      block(
        ['MONDAY', 'TUESDAY', 'THURSDAY'],
        '16:30',
        '18:30',
        'Iced coffee, food, getting ready for shift',
        3,
        0.8,
      ),
      block(
        ['TUESDAY', 'WEDNESDAY', 'FRIDAY'],
        '08:00',
        '15:00',
        'Asleep after a night shift, blackout curtains down',
        1,
        0.9,
      ),
      block(
        ['MONDAY', 'THURSDAY', 'SATURDAY', 'SUNDAY'],
        '01:30',
        '10:30',
        'Asleep',
        1,
        0.8,
      ),
      block(
        ['WEDNESDAY'],
        '17:30',
        '21:00',
        'Evening nursing school classes',
        3,
        0.9,
      ),
      block(
        ['SATURDAY'],
        '11:00',
        '14:00',
        'Saturday nursing school classes',
        3,
        0.85,
      ),
      block(
        ['FRIDAY'],
        '21:00',
        '23:30',
        'A late car meet with Jun, canned coffee in the lot',
        4,
        0.5,
      ),
      block(
        ['SATURDAY'],
        '14:30',
        '17:30',
        'Wrenching on the S2000 in the carport',
        3,
        0.6,
      ),
      block(
        ['SUNDAY'],
        '12:00',
        '18:00',
        "Driving up to Dad's shop in Gardena and staying for dinner",
        3,
        0.5,
      ),
    ],
  },

  Dani: {
    timezone: 'America/New_York',
    blocks: [
      block(EVERY_DAY, '22:00', '05:30', 'Asleep', 1, 0.85),
      block(
        WEEKDAYS,
        '06:00',
        '11:00',
        'Coaching morning classes at the gym',
        5,
        0.95,
      ),
      block(
        WEEKDAYS,
        '11:30',
        '13:00',
        'Training, for once not coaching',
        4,
        0.85,
      ),
      block(
        ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY'],
        '16:00',
        '19:00',
        'Coaching afternoon clients',
        4,
        0.9,
      ),
      block(['THURSDAY'], '19:30', '21:30', 'Rec volleyball league', 5, 0.8),
      block(['SATURDAY'], '08:00', '10:00', 'Long walk with Moose', 3, 0.6),
      block(
        ['SATURDAY'],
        '18:00',
        '21:30',
        'Board game night with friends',
        4,
        0.6,
      ),
      block(
        ['SUNDAY'],
        '10:00',
        '14:00',
        'Meal prep and working in the garden',
        3,
        0.8,
      ),
      block(['SUNDAY'], '17:00', '20:00', 'Sunday dinner with family', 3, 0.7),
    ],
  },

  Solène: {
    timezone: 'America/New_York',
    blocks: [
      block(EVERY_DAY, '02:30', '10:00', 'Asleep', 1, 0.85),
      block(
        ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'FRIDAY'],
        '12:00',
        '18:00',
        'Fittings, pulls and client work',
        4,
        0.75,
      ),
      block(['THURSDAY'], '10:30', '19:00', 'On set styling a shoot', 4, 0.7),
      block(
        EVERY_DAY,
        '23:00',
        '01:30',
        'Wine and sketching on the balcony',
        3,
        0.6,
      ),
      block(
        ['SATURDAY'],
        '13:00',
        '16:00',
        'Digging through vintage shops',
        3,
        0.6,
      ),
      block(
        ['SUNDAY'],
        '11:00',
        '12:00',
        'On the phone with grandmother in Dakar',
        3,
        0.95,
      ),
    ],
  },

  Paloma: {
    timezone: 'America/Los_Angeles',
    blocks: [
      block(EVERY_DAY, '02:30', '10:30', 'Asleep', 1, 0.85),
      block(
        ['TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'],
        '14:00',
        '00:30',
        'Prep and dinner service at the restaurant',
        5,
        0.9,
      ),
      block(
        ['WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'],
        '00:30',
        '02:15',
        'Eating standing up after service, winding down',
        3,
        0.7,
      ),
      block(
        ['SUNDAY'],
        '12:00',
        '16:00',
        "Sunday lunch at abuela's in Boyle Heights",
        3,
        0.95,
      ),
      block(
        ['MONDAY'],
        '11:30',
        '13:30',
        'Farmers market and errands on the day off',
        3,
        0.6,
      ),
      block(
        ['MONDAY'],
        '19:00',
        '22:00',
        'Dodgers on the couch with a beer',
        3,
        0.5,
      ),
    ],
  },

  Hannah: {
    timezone: 'America/Chicago',
    blocks: [
      block(
        ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY'],
        '22:30',
        '05:45',
        'Asleep',
        1,
        0.85,
      ),
      block(['FRIDAY', 'SATURDAY'], '23:30', '07:15', 'Asleep', 1, 0.8),
      block(
        WEEKDAYS,
        '06:00',
        '07:30',
        'Getting Oliver up, fed and out the door',
        3,
        0.9,
      ),
      block(WEEKDAYS, '07:45', '15:30', 'Teaching third grade', 4, 0.95),
      block(
        ['MONDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'],
        '15:30',
        '20:00',
        'Pickup, dinner, homework and bedtime with Oliver',
        3,
        0.85,
      ),
      block(
        ['TUESDAY'],
        '18:30',
        '21:00',
        'Curling league with Dale, Gary and Lyle',
        4,
        0.85,
      ),
      block(
        ['MONDAY', 'WEDNESDAY', 'THURSDAY', 'SUNDAY'],
        '20:15',
        '22:15',
        'Kid-free time: the couch, or a bath and a book',
        3,
        0.7,
      ),
      block(['SATURDAY'], '09:00', '11:30', 'Baking with Oliver', 3, 0.5),
      block(
        ['SUNDAY'],
        '17:00',
        '17:45',
        'Weekly call with Mom in Duluth',
        3,
        0.9,
      ),
    ],
  },

  Margo: {
    timezone: 'America/Los_Angeles',
    blocks: [
      block(EVERY_DAY, '03:00', '11:00', 'Asleep', 1, 0.8),
      block(
        ['WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'],
        '13:00',
        '21:00',
        'Working the counter at the record store on Hawthorne',
        3,
        0.85,
      ),
      block(
        ['MONDAY', 'TUESDAY'],
        '19:00',
        '22:00',
        "Band practice in Theodora's garage",
        4,
        0.75,
      ),
      block(
        ['FRIDAY'],
        '22:00',
        '01:30',
        'Playing a show with Hollow Pines',
        4,
        0.45,
      ),
      block(
        EVERY_DAY.filter((day) => day !== 'FRIDAY'),
        '23:30',
        '02:30',
        'Reading a Regency romance in bed with Morticia',
        3,
        0.55,
      ),
    ],
  },

  Imogen: {
    timezone: 'Europe/London',
    blocks: [
      block(
        ['SUNDAY', 'TUESDAY', 'FRIDAY'],
        '22:45',
        '05:30',
        'Asleep',
        1,
        0.8,
      ),
      block(
        ['MONDAY', 'WEDNESDAY', 'THURSDAY', 'SATURDAY'],
        '23:45',
        '07:30',
        'Asleep',
        1,
        0.75,
      ),
      block(
        ['MONDAY', 'WEDNESDAY', 'SATURDAY'],
        '06:00',
        '07:45',
        'Rowing on the Thames with the university club',
        4,
        0.95,
      ),
      block(
        ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'FRIDAY'],
        '09:30',
        '17:30',
        'Writing the thesis in the Maughan Library',
        3,
        0.65,
      ),
      block(
        ['THURSDAY'],
        '11:00',
        '17:00',
        "Teaching undergraduate seminars at King's",
        4,
        0.9,
      ),
      block(
        ['FRIDAY'],
        '18:30',
        '21:30',
        'Pub quiz with the other PhD students',
        3,
        0.6,
      ),
      block(
        ['SUNDAY'],
        '18:00',
        '19:00',
        'Calling Mum and Dad in Leamington',
        3,
        0.8,
      ),
    ],
  },

  Maze: {
    timezone: null,
    blocks: [
      block(WEEKDAYS, '00:30', '08:00', 'Asleep', 1, 0.8),
      block(['SATURDAY'], '00:30', '09:30', 'Asleep', 1, 0.8),
      block(['SUNDAY'], '00:30', '10:30', 'Asleep', 1, 0.8),
      block(WEEKDAYS, '08:30', '12:00', 'Lectures at Ravenel Academy', 3, 0.6),
      block(
        WEEKDAYS,
        '13:00',
        '16:00',
        'Mana practicals, and experiments that go wrong',
        5,
        0.6,
      ),
      block(
        ['MONDAY', 'WEDNESDAY', 'FRIDAY'],
        '16:30',
        '18:00',
        'Somewhere in the academy archive that is meant to be locked',
        4,
        0.3,
      ),
      block(EVERY_DAY, '19:00', '23:00', 'At the tavern in Freedain', 5, 0.6),
      block(
        ['SATURDAY'],
        '10:00',
        '16:00',
        'Exploring the ruins outside Freedain',
        5,
        0.5,
      ),
      block(
        ['SUNDAY'],
        '11:00',
        '13:00',
        'The Freedain market, eating something too spicy',
        4,
        0.6,
      ),
      block(
        EVERY_DAY,
        '23:30',
        '00:30',
        'Sketching runes and creatures in bed',
        2,
        0.5,
      ),
    ],
  },
};
