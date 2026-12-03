"""NCERT chapter lists the school's syllabus follows, per class and subject code."""
from __future__ import annotations


def _s(text: str) -> list[str]:
    return [c.strip() for c in text.split(";") if c.strip()]


CHAPTERS: dict[tuple[str, str], list[str]] = {
    ("Class 3", "MATH"): _s("Where to Look From; Fun with Numbers; Give and Take; Long and Short; Shapes and Designs; "
                            "Fun with Give and Take; Time Goes On; Who is Heavier?; How Many Times?; Play with Patterns; "
                            "Jugs and Mugs; Can We Share?; Smart Charts; Rupees and Paise"),
    ("Class 4", "MATH"): _s("Building with Bricks; Long and Short; A Trip to Bhopal; Tick-Tick-Tick; The Way the World Looks; "
                            "The Junk Seller; Jugs and Mugs; Carts and Wheels; Halves and Quarters; Play with Patterns; "
                            "Tables and Shares; How Heavy? How Light?; Fields and Fences; Smart Charts"),
    ("Class 5", "MATH"): _s("The Fish Tale; Shapes and Angles; How Many Squares?; Parts and Wholes; Does it Look the Same?; "
                            "Be My Multiple, I'll be Your Factor; Can You See the Pattern?; Mapping Your Way; Boxes and Sketches; "
                            "Tenths and Hundredths; Area and its Boundary; Smart Charts; Ways to Multiply and Divide; How Big? How Heavy?"),
    ("Class 6", "MATH"): _s("Patterns in Mathematics; Lines and Angles; Number Play; Data Handling and Presentation; Prime Time; "
                            "Perimeter and Area; Fractions; Playing with Constructions; Symmetry; The Other Side of Zero"),
    ("Class 7", "MATH"): _s("Integers; Fractions and Decimals; Data Handling; Simple Equations; Lines and Angles; "
                            "The Triangle and its Properties; Comparing Quantities; Rational Numbers; Perimeter and Area; "
                            "Algebraic Expressions; Exponents and Powers; Symmetry; Visualising Solid Shapes"),
    ("Class 8", "MATH"): _s("Rational Numbers; Linear Equations in One Variable; Understanding Quadrilaterals; Data Handling; "
                            "Squares and Square Roots; Cubes and Cube Roots; Comparing Quantities; Algebraic Expressions and Identities; "
                            "Mensuration; Exponents and Powers; Direct and Inverse Proportions; Factorisation; Introduction to Graphs"),
    ("Class 9", "MATH"): _s("Number Systems; Polynomials; Coordinate Geometry; Linear Equations in Two Variables; "
                            "Introduction to Euclid's Geometry; Lines and Angles; Triangles; Quadrilaterals; Circles; "
                            "Heron's Formula; Surface Areas and Volumes; Statistics"),
    ("Class 10", "MATH"): _s("Real Numbers; Polynomials; Pair of Linear Equations in Two Variables; Quadratic Equations; "
                             "Arithmetic Progressions; Triangles; Coordinate Geometry; Introduction to Trigonometry; "
                             "Some Applications of Trigonometry; Circles; Areas Related to Circles; Surface Areas and Volumes; "
                             "Statistics; Probability"),
    ("Class 11", "MATH"): _s("Sets; Relations and Functions; Trigonometric Functions; Complex Numbers and Quadratic Equations; "
                             "Linear Inequalities; Permutations and Combinations; Binomial Theorem; Sequences and Series; "
                             "Straight Lines; Conic Sections; Introduction to Three Dimensional Geometry; Limits and Derivatives; "
                             "Statistics; Probability"),
    ("Class 12", "MATH"): _s("Relations and Functions; Inverse Trigonometric Functions; Matrices; Determinants; "
                             "Continuity and Differentiability; Application of Derivatives; Integrals; Application of Integrals; "
                             "Differential Equations; Vector Algebra; Three Dimensional Geometry; Linear Programming; Probability"),
    ("Class 6", "SCI"): _s("The Wonderful World of Science; Diversity in the Living World; Mindful Eating: A Path to a Healthy Body; "
                           "Exploring Magnets; Measurement of Length and Motion; Materials Around Us; Temperature and its Measurement; "
                           "A Journey through States of Water; Methods of Separation in Everyday Life; "
                           "Living Creatures: Exploring their Characteristics; Nature's Treasures; Beyond Earth"),
    ("Class 7", "SCI"): _s("Nutrition in Plants; Nutrition in Animals; Heat; Acids, Bases and Salts; Physical and Chemical Changes; "
                           "Respiration in Organisms; Transportation in Animals and Plants; Reproduction in Plants; Motion and Time; "
                           "Electric Current and its Effects; Light; Forests: Our Lifeline; Wastewater Story"),
    ("Class 8", "SCI"): _s("Crop Production and Management; Microorganisms: Friend and Foe; Coal and Petroleum; Combustion and Flame; "
                           "Conservation of Plants and Animals; Reproduction in Animals; Reaching the Age of Adolescence; "
                           "Force and Pressure; Friction; Sound; Chemical Effects of Electric Current; Some Natural Phenomena; Light"),
    ("Class 9", "SCI"): _s("Matter in Our Surroundings; Is Matter Around Us Pure?; Atoms and Molecules; Structure of the Atom; "
                           "The Fundamental Unit of Life; Tissues; Motion; Force and Laws of Motion; Gravitation; Work and Energy; "
                           "Sound; Improvement in Food Resources"),
    ("Class 10", "SCI"): _s("Chemical Reactions and Equations; Acids, Bases and Salts; Metals and Non-metals; Carbon and its Compounds; "
                            "Life Processes; Control and Coordination; How do Organisms Reproduce?; Heredity; "
                            "Light - Reflection and Refraction; The Human Eye and the Colourful World; Electricity; "
                            "Magnetic Effects of Electric Current; Our Environment"),
    ("Class 11", "PHY"): _s("Units and Measurements; Motion in a Straight Line; Motion in a Plane; Laws of Motion; "
                            "Work, Energy and Power; System of Particles and Rotational Motion; Gravitation; "
                            "Mechanical Properties of Solids; Mechanical Properties of Fluids; Thermal Properties of Matter; "
                            "Thermodynamics; Kinetic Theory; Oscillations; Waves"),
    ("Class 12", "PHY"): _s("Electric Charges and Fields; Electrostatic Potential and Capacitance; Current Electricity; "
                            "Moving Charges and Magnetism; Magnetism and Matter; Electromagnetic Induction; Alternating Current; "
                            "Electromagnetic Waves; Ray Optics and Optical Instruments; Wave Optics; "
                            "Dual Nature of Radiation and Matter; Atoms; Nuclei; Semiconductor Electronics"),
    ("Class 11", "CHEM"): _s("Some Basic Concepts of Chemistry; Structure of Atom; Classification of Elements and Periodicity in Properties; "
                             "Chemical Bonding and Molecular Structure; Thermodynamics; Equilibrium; Redox Reactions; "
                             "Organic Chemistry: Some Basic Principles and Techniques; Hydrocarbons"),
    ("Class 12", "CHEM"): _s("Solutions; Electrochemistry; Chemical Kinetics; The d- and f-Block Elements; Coordination Compounds; "
                             "Haloalkanes and Haloarenes; Alcohols, Phenols and Ethers; Aldehydes, Ketones and Carboxylic Acids; "
                             "Amines; Biomolecules"),
    ("Class 11", "BIO"): _s("The Living World; Biological Classification; Plant Kingdom; Animal Kingdom; Morphology of Flowering Plants; "
                            "Anatomy of Flowering Plants; Structural Organisation in Animals; Cell: The Unit of Life; Biomolecules; "
                            "Cell Cycle and Cell Division; Photosynthesis in Higher Plants; Respiration in Plants; "
                            "Plant Growth and Development; Breathing and Exchange of Gases; Body Fluids and Circulation"),
    ("Class 12", "BIO"): _s("Sexual Reproduction in Flowering Plants; Human Reproduction; Reproductive Health; "
                            "Principles of Inheritance and Variation; Molecular Basis of Inheritance; Evolution; "
                            "Human Health and Disease; Microbes in Human Welfare; Biotechnology: Principles and Processes; "
                            "Biotechnology and its Applications; Organisms and Populations; Ecosystem; Biodiversity and Conservation"),
    ("Class 11", "ACC"): _s("Introduction to Accounting; Theory Base of Accounting; Recording of Transactions - I; "
                            "Recording of Transactions - II; Bank Reconciliation Statement; Trial Balance and Rectification of Errors; "
                            "Depreciation, Provisions and Reserves; Financial Statements - I; Financial Statements - II"),
    ("Class 12", "ACC"): _s("Accounting for Partnership: Basic Concepts; Reconstitution: Admission of a Partner; "
                            "Retirement and Death of a Partner; Dissolution of Partnership Firm; Accounting for Share Capital; "
                            "Issue and Redemption of Debentures; Financial Statements of a Company; Analysis of Financial Statements; "
                            "Accounting Ratios; Cash Flow Statement"),
    ("Class 11", "BST"): _s("Nature and Purpose of Business; Forms of Business Organisation; Public, Private and Global Enterprises; "
                            "Business Services; Emerging Modes of Business; Social Responsibility of Business and Business Ethics; "
                            "Sources of Business Finance; Small Business and Entrepreneurship; Internal Trade; International Business"),
    ("Class 12", "BST"): _s("Nature and Significance of Management; Principles of Management; Business Environment; Planning; "
                            "Organising; Staffing; Directing; Controlling; Financial Management; Financial Markets; "
                            "Marketing Management; Consumer Protection"),
    ("Class 11", "ECO"): _s("Introduction to Statistics for Economics; Collection of Data; Organisation of Data; Presentation of Data; "
                            "Measures of Central Tendency; Correlation; Index Numbers; Introduction to Microeconomics; "
                            "Theory of Consumer Behaviour; Production and Costs; The Theory of the Firm under Perfect Competition; "
                            "Market Equilibrium"),
    ("Class 12", "ECO"): _s("Introduction to Macroeconomics; National Income Accounting; Money and Banking; "
                            "Determination of Income and Employment; Government Budget and the Economy; Open Economy Macroeconomics; "
                            "Indian Economy on the Eve of Independence; Indian Economy 1950-1990; "
                            "Liberalisation, Privatisation and Globalisation; Human Capital Formation; Rural Development"),
    ("Class 3", "EVS"): _s("Poonam's Day Out; The Plant Fairy; Water O' Water!; Our First School; Chhotu's House; Foods We Eat; "
                           "Saying without Speaking; Flying High; It's Raining; What is Cooking; From Here to There; Work We Do"),
    ("Class 4", "EVS"): _s("Going to School; Ear to Ear; A Day with Nandu; The Story of Amrita; Anita and the Honeybees; "
                           "Omana's Journey; From the Window; Reaching Grandmother's House; Changing Families; "
                           "Hu Tu Tu, Hu Tu Tu; The Valley of Flowers; Changing Times"),
    ("Class 5", "EVS"): _s("Super Senses; A Snake Charmer's Story; From Tasting to Digesting; Mangoes Round the Year; Seeds and Seeds; "
                           "Every Drop Counts; Experiments with Water; A Treat for Mosquitoes; Up You Go!; Walls Tell Stories; "
                           "Sunita in Space; What if it Finishes?"),
    ("Class 6", "SST"): _s("Locating Places on the Earth; Oceans and Continents; Landforms and Life; Timeline and Sources of History; "
                           "India and the World: Land and the People; The Beginnings of Indian Civilisation; India's Cultural Roots; "
                           "Unity in Diversity; Family and Community; Grassroots Democracy; The Value of Work; Economic Activities Around Us"),
    ("Class 7", "SST"): _s("Environment; Inside Our Earth; Our Changing Earth; Air; Water; Tracing Changes Through a Thousand Years; "
                           "New Kings and Kingdoms; The Delhi Sultans; The Mughal Empire; On Equality; Role of the Government in Health; "
                           "How the State Government Works; Markets Around Us"),
    ("Class 8", "SST"): _s("Resources; Land, Soil, Water, Natural Vegetation and Wildlife Resources; Agriculture; Industries; "
                           "Human Resources; How, When and Where; From Trade to Territory; Ruling the Countryside; When People Rebel; "
                           "The Indian Constitution; Understanding Secularism; Parliament and the Making of Laws; Judiciary"),
    ("Class 9", "SST"): _s("The French Revolution; Socialism in Europe and the Russian Revolution; Nazism and the Rise of Hitler; "
                           "India - Size and Location; Physical Features of India; Drainage; Climate; What is Democracy? Why Democracy?; "
                           "Constitutional Design; Electoral Politics; The Story of Village Palampur; People as Resource; "
                           "Poverty as a Challenge"),
    ("Class 10", "SST"): _s("The Rise of Nationalism in Europe; Nationalism in India; The Making of a Global World; "
                            "Print Culture and the Modern World; Resources and Development; Water Resources; Agriculture; "
                            "Minerals and Energy Resources; Power Sharing; Federalism; Political Parties; Development; "
                            "Sectors of the Indian Economy; Money and Credit; Globalisation and the Indian Economy"),
    ("Class 7", "ENG"): _s("Three Questions; A Gift of Chappals; Gopal and the Hilsa Fish; The Ashes That Made Trees Bloom; Quality; "
                           "Expert Detectives; The Invention of Vita-Wonk; Fire: Friend and Foe; A Bicycle in Good Repair; "
                           "The Story of Cricket"),
    ("Class 8", "ENG"): _s("The Best Christmas Present in the World; The Tsunami; Glimpses of the Past; "
                           "Bepin Choudhury's Lapse of Memory; The Summit Within; This is Jody's Fawn; A Visit to Cambridge; "
                           "A Short Monsoon Diary"),
    ("Class 9", "ENG"): _s("The Fun They Had; The Sound of Music; The Little Girl; A Truly Beautiful Mind; The Snake and the Mirror; "
                           "My Childhood; Reach for the Top; Kathmandu; If I Were You"),
    ("Class 10", "ENG"): _s("A Letter to God; Nelson Mandela: Long Walk to Freedom; Two Stories about Flying; "
                            "From the Diary of Anne Frank; Glimpses of India; Mijbil the Otter; Madam Rides the Bus; "
                            "The Sermon at Benares; The Proposal"),
    ("Class 11", "ENG"): _s("The Portrait of a Lady; We're Not Afraid to Die; Discovering Tut: the Saga Continues; "
                            "The Ailing Planet: the Green Movement's Role; The Adventure; Silk Road"),
    ("Class 12", "ENG"): _s("The Last Lesson; Lost Spring; Deep Water; The Rattrap; Indigo; Poets and Pancakes; The Interview; "
                            "Going Places"),
}


def chapters(cname: str, code: str) -> list[str]:
    return CHAPTERS.get((cname, code), [])
