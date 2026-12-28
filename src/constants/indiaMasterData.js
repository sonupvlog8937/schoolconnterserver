const INDIAN_STATES = [
  {
    state: 'Andhra Pradesh',
    code: 'AP',
    districts: [
      { name: 'Visakhapatnam', cities: [{ name: 'Visakhapatnam', lat: 17.6868, lng: 83.2185 }] },
      { name: 'NTR', cities: [{ name: 'Vijayawada', lat: 16.5062, lng: 80.648 }] },
    ],
  },
  {
    state: 'Assam',
    code: 'AS',
    districts: [
      { name: 'Kamrup Metropolitan', cities: [{ name: 'Guwahati', lat: 26.1445, lng: 91.7362 }] },
    ],
  },
  {
    state: 'Bihar',
    code: 'BR',
    districts: [
      {
        name: 'Patna',
        cities: [
          { name: 'Patna', lat: 25.5941, lng: 85.1376 },
          { name: 'Danapur', lat: 25.6366, lng: 85.0434 },
          { name: 'Bihta', lat: 25.5653, lng: 84.8673 },
        ],
      },
      { name: 'Gaya', cities: [{ name: 'Gaya', lat: 24.7914, lng: 85.0002 }] },
      { name: 'Jehanabad', cities: [{ name: 'Jehanabad', lat: 25.2121, lng: 84.9879 }] },
      { name: 'Muzaffarpur', cities: [{ name: 'Muzaffarpur', lat: 26.1209, lng: 85.3647 }] },
      { name: 'Bhagalpur', cities: [{ name: 'Bhagalpur', lat: 25.2425, lng: 86.9842 }] },
      { name: 'Darbhanga', cities: [{ name: 'Darbhanga', lat: 26.1542, lng: 85.8918 }] },
    ],
  },
  {
    state: 'Chandigarh',
    code: 'CH',
    districts: [
      { name: 'Chandigarh', cities: [{ name: 'Chandigarh', lat: 30.7333, lng: 76.7794 }] },
    ],
  },
  {
    state: 'Chhattisgarh',
    code: 'CG',
    districts: [
      { name: 'Raipur', cities: [{ name: 'Raipur', lat: 21.2514, lng: 81.6296 }] },
    ],
  },
  {
    state: 'Delhi',
    code: 'DL',
    districts: [
      { name: 'New Delhi', cities: [{ name: 'New Delhi', lat: 28.6139, lng: 77.209 }] },
      { name: 'South Delhi', cities: [{ name: 'Saket', lat: 28.5245, lng: 77.2066 }] },
      { name: 'East Delhi', cities: [{ name: 'Preet Vihar', lat: 28.6412, lng: 77.295 }] },
    ],
  },
  {
    state: 'Goa',
    code: 'GA',
    districts: [
      { name: 'North Goa', cities: [{ name: 'Panaji', lat: 15.4909, lng: 73.8278 }] },
    ],
  },
  {
    state: 'Gujarat',
    code: 'GJ',
    districts: [
      { name: 'Ahmedabad', cities: [{ name: 'Ahmedabad', lat: 23.0225, lng: 72.5714 }] },
      { name: 'Surat', cities: [{ name: 'Surat', lat: 21.1702, lng: 72.8311 }] },
    ],
  },
  {
    state: 'Haryana',
    code: 'HR',
    districts: [
      { name: 'Gurugram', cities: [{ name: 'Gurugram', lat: 28.4595, lng: 77.0266 }] },
      { name: 'Faridabad', cities: [{ name: 'Faridabad', lat: 28.4089, lng: 77.3178 }] },
    ],
  },
  {
    state: 'Himachal Pradesh',
    code: 'HP',
    districts: [{ name: 'Shimla', cities: [{ name: 'Shimla', lat: 31.1048, lng: 77.1734 }] }],
  },
  {
    state: 'Jharkhand',
    code: 'JH',
    districts: [
      { name: 'Ranchi', cities: [{ name: 'Ranchi', lat: 23.3441, lng: 85.3096 }] },
      { name: 'East Singhbhum', cities: [{ name: 'Jamshedpur', lat: 22.8046, lng: 86.2029 }] },
    ],
  },
  {
    state: 'Karnataka',
    code: 'KA',
    districts: [
      { name: 'Bengaluru Urban', cities: [{ name: 'Bengaluru', lat: 12.9716, lng: 77.5946 }] },
      { name: 'Mysuru', cities: [{ name: 'Mysuru', lat: 12.2958, lng: 76.6394 }] },
    ],
  },
  {
    state: 'Kerala',
    code: 'KL',
    districts: [
      { name: 'Ernakulam', cities: [{ name: 'Kochi', lat: 9.9312, lng: 76.2673 }] },
      { name: 'Thiruvananthapuram', cities: [{ name: 'Thiruvananthapuram', lat: 8.5241, lng: 76.9366 }] },
    ],
  },
  {
    state: 'Madhya Pradesh',
    code: 'MP',
    districts: [
      { name: 'Bhopal', cities: [{ name: 'Bhopal', lat: 23.2599, lng: 77.4126 }] },
      { name: 'Indore', cities: [{ name: 'Indore', lat: 22.7196, lng: 75.8577 }] },
    ],
  },
  {
    state: 'Maharashtra',
    code: 'MH',
    districts: [
      { name: 'Mumbai Suburban', cities: [{ name: 'Mumbai', lat: 19.076, lng: 72.8777 }] },
      { name: 'Pune', cities: [{ name: 'Pune', lat: 18.5204, lng: 73.8567 }] },
      { name: 'Nagpur', cities: [{ name: 'Nagpur', lat: 21.1458, lng: 79.0882 }] },
    ],
  },
  {
    state: 'Odisha',
    code: 'OD',
    districts: [{ name: 'Khordha', cities: [{ name: 'Bhubaneswar', lat: 20.2961, lng: 85.8245 }] }],
  },
  {
    state: 'Punjab',
    code: 'PB',
    districts: [
      { name: 'Ludhiana', cities: [{ name: 'Ludhiana', lat: 30.901, lng: 75.8573 }] },
      { name: 'Amritsar', cities: [{ name: 'Amritsar', lat: 31.634, lng: 74.8723 }] },
    ],
  },
  {
    state: 'Rajasthan',
    code: 'RJ',
    districts: [
      { name: 'Jaipur', cities: [{ name: 'Jaipur', lat: 26.9124, lng: 75.7873 }] },
      { name: 'Jodhpur', cities: [{ name: 'Jodhpur', lat: 26.2389, lng: 73.0243 }] },
      { name: 'Kota', cities: [{ name: 'Kota', lat: 25.2138, lng: 75.8648 }] },
    ],
  },
  {
    state: 'Tamil Nadu',
    code: 'TN',
    districts: [
      { name: 'Chennai', cities: [{ name: 'Chennai', lat: 13.0827, lng: 80.2707 }] },
      { name: 'Coimbatore', cities: [{ name: 'Coimbatore', lat: 11.0168, lng: 76.9558 }] },
    ],
  },
  {
    state: 'Telangana',
    code: 'TS',
    districts: [
      { name: 'Hyderabad', cities: [{ name: 'Hyderabad', lat: 17.385, lng: 78.4867 }] },
    ],
  },
  {
    state: 'Uttar Pradesh',
    code: 'UP',
    districts: [
      { name: 'Lucknow', cities: [{ name: 'Lucknow', lat: 26.8467, lng: 80.9462 }] },
      { name: 'Gautam Buddha Nagar', cities: [{ name: 'Noida', lat: 28.5355, lng: 77.391 }] },
      { name: 'Varanasi', cities: [{ name: 'Varanasi', lat: 25.3176, lng: 82.9739 }] },
      { name: 'Prayagraj', cities: [{ name: 'Prayagraj', lat: 25.4358, lng: 81.8463 }] },
      { name: 'Kanpur Nagar', cities: [{ name: 'Kanpur', lat: 26.4499, lng: 80.3319 }] },
    ],
  },
  {
    state: 'Uttarakhand',
    code: 'UK',
    districts: [{ name: 'Dehradun', cities: [{ name: 'Dehradun', lat: 30.3165, lng: 78.0322 }] }],
  },
  {
    state: 'West Bengal',
    code: 'WB',
    districts: [
      { name: 'Kolkata', cities: [{ name: 'Kolkata', lat: 22.5726, lng: 88.3639 }] },
      { name: 'Darjeeling', cities: [{ name: 'Siliguri', lat: 26.7271, lng: 88.3953 }] },
    ],
  },
  { state: 'Arunachal Pradesh', code: 'AR', districts: [{ name: 'Papum Pare', cities: [{ name: 'Itanagar', lat: 27.0844, lng: 93.6053 }] }] },
  { state: 'Manipur', code: 'MN', districts: [{ name: 'Imphal West', cities: [{ name: 'Imphal', lat: 24.817, lng: 93.9368 }] }] },
  { state: 'Meghalaya', code: 'ML', districts: [{ name: 'East Khasi Hills', cities: [{ name: 'Shillong', lat: 25.5788, lng: 91.8933 }] }] },
  { state: 'Mizoram', code: 'MZ', districts: [{ name: 'Aizawl', cities: [{ name: 'Aizawl', lat: 23.7271, lng: 92.7176 }] }] },
  { state: 'Nagaland', code: 'NL', districts: [{ name: 'Kohima', cities: [{ name: 'Kohima', lat: 25.6751, lng: 94.1086 }] }] },
  { state: 'Sikkim', code: 'SK', districts: [{ name: 'Gangtok', cities: [{ name: 'Gangtok', lat: 27.3389, lng: 88.6065 }] }] },
  { state: 'Tripura', code: 'TR', districts: [{ name: 'West Tripura', cities: [{ name: 'Agartala', lat: 23.8315, lng: 91.2868 }] }] },
  { state: 'Jammu and Kashmir', code: 'JK', districts: [{ name: 'Srinagar', cities: [{ name: 'Srinagar', lat: 34.0837, lng: 74.7973 }] }, { name: 'Jammu', cities: [{ name: 'Jammu', lat: 32.7266, lng: 74.857 }] }] },
  { state: 'Ladakh', code: 'LA', districts: [{ name: 'Leh', cities: [{ name: 'Leh', lat: 34.1526, lng: 77.5771 }] }] },
  { state: 'Puducherry', code: 'PY', districts: [{ name: 'Puducherry', cities: [{ name: 'Puducherry', lat: 11.9416, lng: 79.8083 }] }] },
  { state: 'Andaman and Nicobar Islands', code: 'AN', districts: [{ name: 'South Andaman', cities: [{ name: 'Port Blair', lat: 11.6234, lng: 92.7265 }] }] },
  { state: 'Dadra and Nagar Haveli and Daman and Diu', code: 'DN', districts: [{ name: 'Daman', cities: [{ name: 'Daman', lat: 20.3974, lng: 72.8328 }] }] },
  { state: 'Lakshadweep', code: 'LD', districts: [{ name: 'Lakshadweep', cities: [{ name: 'Kavaratti', lat: 10.5593, lng: 72.6358 }] }] },
];

const SCHOOL_BOARDS = [
  'CBSE',
  'ICSE',
  'ISC',
  'IB',
  'IGCSE',
  'Bihar Board (BSEB)',
  'UP Board',
  'Maharashtra State Board',
  'RBSE',
  'Karnataka SSLC / PUC',
  'Tamil Nadu State Board',
  'West Bengal Board (WBBSE/WBCHSE)',
  'MP Board',
  'Gujarat Board (GSEB)',
  'Other State Board',
];

const SCHOOL_CATEGORIES = [
  'Pre-Primary / Play School',
  'Primary School (1-5)',
  'Upper Primary / Middle (1-8)',
  'Secondary School (1-10)',
  'Senior Secondary School (1-12)',
  'Residential / Boarding School',
  'International School',
  'Special Education School',
  'Coaching / Foundation Academy',
];

const SCHOOL_MANAGEMENT_TYPES = [
  'Private Unaided',
  'Private Aided',
  'Trust / Society Run',
  'Government',
  'Kendriya Vidyalaya / Navodaya',
  'Minority Institution',
  'International Group',
];

const JOB_CATEGORIES = [
  'PGT Teacher',
  'TGT Teacher',
  'PRT Teacher',
  'Nursery Teacher',
  'Pre-Primary Teacher',
  'Primary Teacher',
  'Secondary Teacher',
  'Senior Secondary Teacher',
  'Subject Teacher',
  'Computer Teacher',
  'Sports Teacher',
  'Art Teacher',
  'Music Teacher',
  'Special Educator',
  'Principal',
  'Vice Principal',
  'Academic Coordinator',
  'Other Education Staff',
];

const TEACHING_SUBJECTS = [
  'Mathematics',
  'Physics',
  'Chemistry',
  'Biology',
  'Science',
  'English',
  'Hindi',
  'Sanskrit',
  'Social Science',
  'History',
  'Geography',
  'Political Science',
  'Economics',
  'Accountancy',
  'Business Studies',
  'Computer Science',
  'Informatics Practices',
  'Physical Education',
  'Fine Arts',
  'Music',
  'Dance',
  'Psychology',
  'Sociology',
  'Environmental Studies (EVS)',
  'All Subjects (PRT / Nursery)',
  'Special Education',
];

const QUALIFICATION_TYPES = [
  'D.El.Ed / BTC',
  'B.El.Ed',
  'B.Ed',
  'M.Ed',
  'NTT / Montessori',
  'B.A.',
  'B.Sc.',
  'B.Com.',
  'BCA / B.Tech',
  'M.A.',
  'M.Sc.',
  'M.Com.',
  'MCA / M.Tech',
  'Ph.D.',
  'B.P.Ed / M.P.Ed',
  'CTET Qualified',
  'STET / State TET Qualified',
];

const CLASSES_LIST = [
  'Playgroup / Nursery',
  'LKG / UKG',
  'Class 1-5 (Primary)',
  'Class 6-8 (Middle)',
  'Class 9-10 (Secondary)',
  'Class 11-12 (Senior Secondary)',
];

const JOB_TYPES = ['Full Time', 'Part Time', 'Permanent', 'Contract', 'Visiting / Guest'];

const LANGUAGES_LIST = [
  'English',
  'Hindi',
  'Bengali',
  'Marathi',
  'Telugu',
  'Tamil',
  'Gujarati',
  'Urdu',
  'Kannada',
  'Odia',
  'Malayalam',
  'Punjabi',
  'Assamese',
  'Maithili',
  'Bhojpuri',
  'Sanskrit',
];

const FACILITIES_LIST = [
  'Smart Classrooms',
  'Science Laboratories',
  'Computer & Robotics Lab',
  'Library',
  'Sports Ground',
  'Indoor Auditorium',
  'Transport / School Bus',
  'CCTV & Security',
  'Hostel / Boarding',
  'Cafeteria',
  'Medical Room',
  'Wi-Fi Campus',
  'Art & Music Studio',
  'Inclusive / Accessible Campus',
];

function findCityCoords(stateName, cityName) {
  const norm = (s) => (s || '').toLowerCase().trim();
  for (const st of INDIAN_STATES) {
    if (stateName && norm(st.state) !== norm(stateName)) continue;
    for (const d of st.districts) {
      for (const c of d.cities) {
        if (norm(c.name) === norm(cityName)) return [c.lng, c.lat];
      }
      if (norm(d.name) === norm(cityName) && d.cities[0]) {
        return [d.cities[0].lng, d.cities[0].lat];
      }
    }
  }
  return null;
}

module.exports = {
  INDIAN_STATES,
  SCHOOL_BOARDS,
  SCHOOL_CATEGORIES,
  SCHOOL_MANAGEMENT_TYPES,
  JOB_CATEGORIES,
  TEACHING_SUBJECTS,
  QUALIFICATION_TYPES,
  CLASSES_LIST,
  JOB_TYPES,
  LANGUAGES_LIST,
  FACILITIES_LIST,
  findCityCoords,
};
