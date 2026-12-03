"""Green Valley's library catalogue: what a CBSE school library in Bengaluru holds.

Titles and authors are real books; the ISBNs are made up in the real shape
(978-81-..., with a correct ISBN-13 check digit) and are not those books' ISBNs.
Most of the stock came over in the March 2024 import; the rest arrived in the
June purchases and the November book fairs since.
"""
from __future__ import annotations

from datetime import date

CATEGORIES = [
    ("Fiction", "FIC"), ("Children's Books", "CHB"), ("Non-Fiction", "NFI"), ("Biography", "BIO"),
    ("Science & Technology", "SCI"), ("Mathematics", "MAT"), ("History & Geography", "HIS"),
    ("Reference", "REF"), ("Competitive Exams", "CMP"), ("Indian Languages", "IND"),
]

# (category, level, author, [titles]); level is who borrows it: junior (Class 1-5),
# middle (6-8), senior (9-12) or all.
SHELVES = [
    ("Children's Books", "junior", "Enid Blyton", [
        "Five on a Treasure Island", "Five Go Adventuring Again", "Five Run Away Together", "Five Go to Smuggler's Top",
        "Five Go Off in a Caravan", "Five on Kirrin Island Again", "Five Go Off to Camp", "Five Get into Trouble",
        "The Enchanted Wood", "The Magic Faraway Tree", "The Folk of the Faraway Tree", "Malory Towers: First Term",
        "The Naughtiest Girl in the School", "The Secret Seven", "The Island of Adventure"]),
    ("Children's Books", "junior", "Roald Dahl", [
        "Charlie and the Chocolate Factory", "Matilda", "The BFG", "James and the Giant Peach", "The Witches",
        "Fantastic Mr Fox", "Danny, the Champion of the World", "The Twits", "George's Marvellous Medicine",
        "Esio Trot"]),
    ("Children's Books", "junior", "Sudha Murty", [
        "Grandma's Bag of Stories", "How I Taught My Grandmother to Read", "The Magic Drum and Other Favourite Stories",
        "The Bird with Golden Wings", "The Magic of the Lost Temple", "The Upside-Down King", "The Daughter from a "
        "Wishing Tree", "Grandparents' Bag of Stories"]),
    ("Children's Books", "junior", "Ruskin Bond", [
        "The Blue Umbrella", "The Room on the Roof", "Rusty, the Boy from the Hills", "Angry River",
        "Tales of Fosterganj", "The Cherry Tree", "Panther's Moon and Other Stories", "Getting Granny's Glasses"]),
    ("Children's Books", "junior", "Anant Pai (ed.)", [
        "Amar Chitra Katha: Shivaji", "Amar Chitra Katha: Birbal the Wise", "Amar Chitra Katha: Tenali Raman",
        "Amar Chitra Katha: Krishnadeva Raya", "Amar Chitra Katha: Kittur Chennamma", "Amar Chitra Katha: Ashoka",
        "Amar Chitra Katha: Panchatantra - The Jackal and the Drum", "Amar Chitra Katha: Swami Vivekananda",
        "Amar Chitra Katha: Rani of Jhansi", "Amar Chitra Katha: Hanuman", "Tinkle Double Digest No. 12",
        "Tinkle Double Digest No. 18", "Tinkle Holiday Special 2023"]),
    ("Children's Books", "junior", "Geronimo Stilton", [
        "Lost Treasure of the Emerald Eye", "The Curse of the Cheese Pyramid", "Cat and Mouse in a Haunted House",
        "The Phantom of the Subway", "The Kingdom of Fantasy"]),
    ("Children's Books", "junior", "Dr. Seuss", ["The Cat in the Hat", "Green Eggs and Ham", "Oh, the Places You'll Go!",
                                                  "How the Grinch Stole Christmas!"]),
    ("Fiction", "middle", "J.K. Rowling", [
        "Harry Potter and the Philosopher's Stone", "Harry Potter and the Chamber of Secrets",
        "Harry Potter and the Prisoner of Azkaban", "Harry Potter and the Goblet of Fire",
        "Harry Potter and the Order of the Phoenix", "Harry Potter and the Half-Blood Prince",
        "Harry Potter and the Deathly Hallows"]),
    ("Fiction", "middle", "Rick Riordan", [
        "The Lightning Thief", "The Sea of Monsters", "The Titan's Curse", "The Battle of the Labyrinth",
        "The Last Olympian", "The Lost Hero"]),
    ("Fiction", "middle", "Carolyn Keene", ["The Secret of the Old Clock", "The Hidden Staircase",
                                            "The Bungalow Mystery", "The Mystery at Lilac Inn"]),
    ("Fiction", "middle", "Franklin W. Dixon", ["The Tower Treasure", "The House on the Cliff",
                                                "The Secret of the Old Mill", "The Missing Chums"]),
    ("Fiction", "middle", "R.K. Narayan", ["Swami and Friends", "Malgudi Days", "The Bachelor of Arts",
                                           "The English Teacher", "The Guide", "The Man-Eater of Malgudi"]),
    ("Fiction", "middle", "Satyajit Ray", ["The Adventures of Feluda", "Feluda's Last Case", "The Emperor's Ring",
                                           "Professor Shonku Stories"]),
    ("Fiction", "middle", "Jeff Kinney", ["Diary of a Wimpy Kid", "Rodrick Rules", "The Last Straw", "Dog Days",
                                          "The Long Haul"]),
    ("Fiction", "middle", "R.J. Palacio", ["Wonder"]),
    ("Fiction", "middle", "Lewis Carroll", ["Alice's Adventures in Wonderland", "Through the Looking-Glass"]),
    ("Fiction", "middle", "Mark Twain", ["The Adventures of Tom Sawyer", "Adventures of Huckleberry Finn",
                                         "The Prince and the Pauper"]),
    ("Fiction", "middle", "Robert Louis Stevenson", ["Treasure Island", "Kidnapped"]),
    ("Fiction", "middle", "Rudyard Kipling", ["The Jungle Book", "Kim", "Just So Stories"]),
    ("Fiction", "senior", "Harper Lee", ["To Kill a Mockingbird"]),
    ("Fiction", "senior", "George Orwell", ["Animal Farm", "Nineteen Eighty-Four"]),
    ("Fiction", "senior", "Jane Austen", ["Pride and Prejudice", "Emma", "Sense and Sensibility"]),
    ("Fiction", "senior", "Charles Dickens", ["Great Expectations", "Oliver Twist", "A Tale of Two Cities",
                                              "David Copperfield", "A Christmas Carol"]),
    ("Fiction", "senior", "Rabindranath Tagore", ["Gitanjali", "The Home and the World", "Kabuliwala and Other Stories",
                                                  "The Post Office"]),
    ("Fiction", "senior", "Premchand", ["Godaan", "Nirmala", "The Shroud and Other Stories"]),
    ("Fiction", "senior", "Chetan Bhagat", ["Five Point Someone", "The 3 Mistakes of My Life", "2 States"]),
    ("Fiction", "senior", "Arundhati Roy", ["The God of Small Things"]),
    ("Fiction", "senior", "Khushwant Singh", ["Train to Pakistan"]),
    ("Fiction", "senior", "Paulo Coelho", ["The Alchemist", "Veronika Decides to Die"]),
    ("Fiction", "senior", "Arthur Conan Doyle", ["The Adventures of Sherlock Holmes", "The Hound of the Baskervilles",
                                                 "A Study in Scarlet", "The Sign of the Four"]),
    ("Fiction", "senior", "Agatha Christie", ["Murder on the Orient Express", "And Then There Were None",
                                              "The Murder of Roger Ackroyd", "Death on the Nile", "The ABC Murders"]),
    ("Fiction", "senior", "J.R.R. Tolkien", ["The Hobbit", "The Fellowship of the Ring", "The Two Towers",
                                             "The Return of the King"]),
    ("Fiction", "senior", "Amish Tripathi", ["The Immortals of Meluha", "The Secret of the Nagas",
                                             "The Oath of the Vayuputras"]),
    ("Biography", "all", "A.P.J. Abdul Kalam", ["Wings of Fire", "Ignited Minds", "My Journey", "You Are Born to Blossom"]),
    ("Biography", "all", "M.K. Gandhi", ["The Story of My Experiments with Truth"]),
    ("Biography", "senior", "Jawaharlal Nehru", ["The Discovery of India", "Glimpses of World History",
                                                 "Letters from a Father to His Daughter"]),
    ("Biography", "all", "Anne Frank", ["The Diary of a Young Girl"]),
    ("Biography", "senior", "Helen Keller", ["The Story of My Life"]),
    ("Biography", "all", "Malala Yousafzai", ["I Am Malala"]),
    ("Biography", "senior", "Walter Isaacson", ["Steve Jobs", "Einstein: His Life and Universe", "Leonardo da Vinci"]),
    ("Biography", "middle", "Sachin Tendulkar", ["Playing It My Way"]),
    ("Biography", "middle", "Mary Kom", ["Unbreakable"]),
    ("Biography", "senior", "Sudha Murty", ["Wise and Otherwise", "The Old Man and His God", "Three Thousand Stitches"]),
    ("Non-Fiction", "senior", "Yuval Noah Harari", ["Sapiens: A Brief History of Humankind", "Homo Deus"]),
    ("Non-Fiction", "senior", "Stephen R. Covey", ["The 7 Habits of Highly Effective People"]),
    ("Non-Fiction", "senior", "Sean Covey", ["The 7 Habits of Highly Effective Teens"]),
    ("Non-Fiction", "senior", "Dale Carnegie", ["How to Win Friends and Influence People"]),
    ("Non-Fiction", "middle", "Shashi Tharoor", ["An Era of Darkness", "Why I Am a Hindu"]),
    ("Non-Fiction", "senior", "Ramachandra Guha", ["India After Gandhi", "Gandhi Before India"]),
    ("Non-Fiction", "middle", "Bill Bryson", ["A Short History of Nearly Everything", "A Really Short History of Nearly "
                                              "Everything"]),
    ("Science & Technology", "senior", "Stephen Hawking", ["A Brief History of Time", "The Universe in a Nutshell",
                                                           "Brief Answers to the Big Questions"]),
    ("Science & Technology", "senior", "Richard Feynman", ["Surely You're Joking, Mr. Feynman!",
                                                           "Six Easy Pieces"]),
    ("Science & Technology", "senior", "Carl Sagan", ["Cosmos", "Pale Blue Dot"]),
    ("Science & Technology", "middle", "DK", ["Eyewitness: Planets", "Eyewitness: Human Body", "Eyewitness: Dinosaur",
                                              "How Things Work Encyclopedia", "Science Encyclopedia",
                                              "The Way Things Work Now"]),
    ("Science & Technology", "junior", "Usborne", ["See Inside Your Body", "Look Inside Space",
                                                   "First Encyclopedia of Animals", "Why Do We Need Bees?"]),
    ("Science & Technology", "middle", "Jayant Narlikar", ["The Return of Vaman", "Tales of the Future"]),
    ("Mathematics", "middle", "R.S. Aggarwal", ["Secondary School Mathematics for Class 9",
                                                "Secondary School Mathematics for Class 10", "Quantitative Aptitude",
                                                "A Modern Approach to Verbal and Non-Verbal Reasoning"]),
    ("Mathematics", "senior", "R.D. Sharma", ["Mathematics for Class 9", "Mathematics for Class 10",
                                              "Mathematics for Class 11", "Mathematics for Class 12 (Vol. 1)",
                                              "Mathematics for Class 12 (Vol. 2)", "Objective Mathematics"]),
    ("Mathematics", "senior", "S.L. Loney", ["The Elements of Coordinate Geometry", "Plane Trigonometry"]),
    ("Mathematics", "middle", "Shakuntala Devi", ["Figuring: The Joy of Numbers", "Puzzles to Puzzle You",
                                                  "Mathability"]),
    ("Mathematics", "senior", "Simon Singh", ["Fermat's Last Theorem", "The Code Book"]),
    ("History & Geography", "middle", "Oxford", ["Oxford Student Atlas for India", "Oxford School Atlas"]),
    ("History & Geography", "senior", "Bipan Chandra", ["India's Struggle for Independence", "History of Modern India"]),
    ("History & Geography", "senior", "Romila Thapar", ["Early India: From the Origins to AD 1300"]),
    ("History & Geography", "middle", "Roshen Dalal", ["The Puffin History of India (Vol. 1)",
                                                       "The Puffin History of India (Vol. 2)"]),
    ("History & Geography", "senior", "Majid Husain", ["Geography of India", "World Geography"]),
    ("Reference", "all", "Oxford", ["Oxford Advanced Learner's Dictionary", "Oxford Thesaurus of English",
                                    "Oxford English-Hindi Dictionary", "Oxford Children's Encyclopedia"]),
    ("Reference", "all", "Merriam-Webster", ["Merriam-Webster's Collegiate Dictionary"]),
    ("Reference", "all", "Wren & Martin", ["High School English Grammar and Composition"]),
    ("Reference", "all", "Manorama", ["Manorama Year Book 2024", "Manorama Year Book 2025", "Manorama Year Book 2026"]),
    ("Reference", "all", "Pearson", ["General Knowledge 2025", "Pearson General Studies Manual"]),
    ("Reference", "all", "Encyclopaedia Britannica", ["Children's Britannica (Vol. 1-20)", "Britannica Concise "
                                                      "Encyclopedia"]),
    ("Competitive Exams", "senior", "H.C. Verma", ["Concepts of Physics (Part 1)", "Concepts of Physics (Part 2)"]),
    ("Competitive Exams", "senior", "D.C. Pandey", ["Understanding Physics: Mechanics", "Understanding Physics: "
                                                    "Electricity and Magnetism"]),
    ("Competitive Exams", "senior", "O.P. Tandon", ["Physical Chemistry", "Organic Chemistry", "Inorganic Chemistry"]),
    ("Competitive Exams", "senior", "M.S. Chouhan", ["Advanced Problems in Organic Chemistry"]),
    ("Competitive Exams", "senior", "Trueman", ["Trueman's Elementary Biology (Vol. 1)",
                                                "Trueman's Elementary Biology (Vol. 2)"]),
    ("Competitive Exams", "senior", "Arihant", ["NTSE Stage 1 Guide", "KVPY Solved Papers", "40 Days JEE Main Physics",
                                                "NEET Chapterwise Solutions Biology", "CUET UG General Test Guide",
                                                "Olympiad Champs Mathematics Class 8"]),
    ("Competitive Exams", "senior", "T.S. Grewal", ["Double Entry Book Keeping (Class 11)", "Analysis of Financial "
                                                    "Statements (Class 12)"]),
    ("Competitive Exams", "senior", "Sandeep Garg", ["Introductory Microeconomics", "Introductory Macroeconomics"]),
    ("Indian Languages", "all", "Kuvempu", ["Malegalalli Madumagalu", "Kanooru Heggadithi", "Bommanahalliya Kindari "
                                            "Jogi"]),
    ("Indian Languages", "all", "Poornachandra Tejaswi", ["Karvalo", "Chidambara Rahasya", "Jugari Cross"]),
    ("Indian Languages", "all", "S.L. Bhyrappa", ["Parva", "Aavarana", "Vamshavruksha"]),
    ("Indian Languages", "all", "Harivansh Rai Bachchan", ["Madhushala"]),
    ("Indian Languages", "all", "Premchand", ["Idgah aur Anya Kahaniyan", "Panch Parmeshwar"]),
    ("Indian Languages", "all", "Panchatantra (Hindi)", ["Panchatantra ki Kahaniyan", "Akbar Birbal ke Kisse",
                                                         "Vikram Betaal"]),
]

# Added as the roll grew past a thousand: more series for the junior and middle shelves.
SHELVES += [
    ("Children's Books", "junior", "Hergé", [
        "The Adventures of Tintin: Tintin in America", "The Adventures of Tintin: The Blue Lotus",
        "The Adventures of Tintin: The Black Island", "The Adventures of Tintin: King Ottokar's Sceptre",
        "The Adventures of Tintin: The Crab with the Golden Claws", "The Adventures of Tintin: The Secret of the Unicorn",
        "The Adventures of Tintin: Red Rackham's Treasure", "The Adventures of Tintin: Destination Moon",
        "The Adventures of Tintin: Explorers on the Moon", "The Adventures of Tintin: Tintin in Tibet"]),
    ("Children's Books", "junior", "René Goscinny", [
        "Asterix the Gaul", "Asterix and the Golden Sickle", "Asterix and Cleopatra", "Asterix in Britain",
        "Asterix and the Big Fight", "Asterix the Legionary", "Asterix at the Olympic Games", "Asterix in Spain"]),
    ("Children's Books", "junior", "Mary Pope Osborne", [
        "Magic Tree House: Dinosaurs Before Dark", "Magic Tree House: The Knight at Dawn",
        "Magic Tree House: Mummies in the Morning", "Magic Tree House: Pirates Past Noon",
        "Magic Tree House: Night of the Ninjas", "Magic Tree House: Afternoon on the Amazon"]),
    ("Children's Books", "junior", "Enid Blyton", [
        "Five Go Off to Camp Again", "Five on a Hike Together", "Five Have a Wonderful Time", "Five Go Down to the Sea",
        "Secret Seven Adventure", "Well Done, Secret Seven", "Second Form at Malory Towers", "Third Year at Malory Towers",
        "The Twins at St Clare's", "Summer Term at St Clare's"]),
    ("Children's Books", "junior", "Ruskin Bond", ["The Adventures of Rusty", "Tigers Forever", "Dust on the Mountain",
                                                   "The Night Train at Deoli", "Hip-Hop Nature Boy"]),
    ("Children's Books", "junior", "Anant Pai (ed.)", [
        "Amar Chitra Katha: Chanakya", "Amar Chitra Katha: Akbar", "Amar Chitra Katha: Basava",
        "Amar Chitra Katha: Tales of Vikramaditya", "Amar Chitra Katha: Subhas Chandra Bose",
        "Tinkle Double Digest No. 21", "Tinkle Double Digest No. 25", "Tinkle Holiday Special 2025"]),
    ("Fiction", "middle", "R.L. Stine", [
        "Goosebumps: Welcome to Dead House", "Goosebumps: Night of the Living Dummy", "Goosebumps: The Haunted Mask",
        "Goosebumps: Say Cheese and Die!", "Goosebumps: One Day at HorrorLand", "Goosebumps: The Curse of the Mummy's Tomb"]),
    ("Fiction", "middle", "C.S. Lewis", [
        "The Magician's Nephew", "The Lion, the Witch and the Wardrobe", "The Horse and His Boy", "Prince Caspian",
        "The Voyage of the Dawn Treader", "The Silver Chair", "The Last Battle"]),
    ("Fiction", "middle", "Rick Riordan", ["The Son of Neptune", "The Mark of Athena", "The House of Hades",
                                           "The Blood of Olympus", "The Red Pyramid", "The Throne of Fire"]),
    ("Fiction", "middle", "Jeff Kinney", ["The Third Wheel", "Hard Luck", "The Getaway", "Double Down", "Wrecking Ball"]),
    ("Fiction", "middle", "Carolyn Keene", ["The Clue in the Diary", "The Secret of Red Gate Farm",
                                            "The Password to Larkspur Lane", "The Clue of the Broken Locket"]),
    ("Fiction", "middle", "Franklin W. Dixon", ["Hunting for Hidden Gold", "The Shore Road Mystery",
                                                "The Secret of the Caves"]),
    ("Fiction", "middle", "Michael Morpurgo", ["War Horse", "Kensuke's Kingdom", "Private Peaceful",
                                               "The Butterfly Lion", "Born to Run"]),
    ("Fiction", "middle", "Jules Verne", ["Around the World in Eighty Days", "Twenty Thousand Leagues Under the Sea",
                                          "Journey to the Centre of the Earth", "The Mysterious Island"]),
    ("Fiction", "middle", "Anita Desai", ["The Village by the Sea"]),
    ("Fiction", "middle", "Roald Dahl", ["Boy: Tales of Childhood", "Going Solo", "The Wonderful Story of Henry Sugar"]),
    ("Fiction", "senior", "H.G. Wells", ["The Time Machine", "The War of the Worlds", "The Invisible Man"]),
    ("Fiction", "senior", "Agatha Christie", ["The Mysterious Affair at Styles", "Evil Under the Sun",
                                              "Five Little Pigs", "Crooked House"]),
    ("Fiction", "senior", "Arthur Conan Doyle", ["The Memoirs of Sherlock Holmes", "The Return of Sherlock Holmes",
                                                 "The Valley of Fear"]),
    ("Fiction", "senior", "Ruskin Bond", ["A Flight of Pigeons", "Delhi Is Not Far", "The Sensualist and Other Stories"]),
    ("Fiction", "senior", "Vikram Seth", ["A Suitable Boy", "Beastly Tales from Here and There"]),
    ("Fiction", "senior", "Amitav Ghosh", ["The Hungry Tide", "The Shadow Lines"]),
    ("Fiction", "senior", "Markus Zusak", ["The Book Thief"]),
    ("Fiction", "senior", "John Steinbeck", ["Of Mice and Men", "The Pearl"]),
    ("Fiction", "senior", "Ernest Hemingway", ["The Old Man and the Sea"]),
    ("Non-Fiction", "middle", "Terry Deary", [
        "Horrible Histories: The Rotten Romans", "Horrible Histories: The Awesome Egyptians",
        "Horrible Histories: The Groovy Greeks", "Horrible Histories: The Vicious Vikings",
        "Horrible Histories: The Measly Middle Ages", "Horrible Histories: The Terrible Tudors"]),
    ("Science & Technology", "middle", "Nick Arnold", ["Horrible Science: Ugly Bugs", "Horrible Science: Blood, Bones "
                                                       "and Body Bits", "Horrible Science: Chemical Chaos",
                                                       "Horrible Science: Space, Stars and Slimy Aliens"]),
    ("Science & Technology", "senior", "Siddhartha Mukherjee", ["The Gene: An Intimate History",
                                                                "The Emperor of All Maladies"]),
    ("Mathematics", "middle", "Kjartan Poskitt", ["Murderous Maths: Guaranteed to Bend Your Brain",
                                                  "Murderous Maths: The Essential Arithmetricks"]),
    ("Competitive Exams", "senior", "NCERT", ["NCERT Exemplar Problems Mathematics Class 10",
                                              "NCERT Exemplar Problems Science Class 10",
                                              "NCERT Exemplar Problems Physics Class 12",
                                              "NCERT Exemplar Problems Chemistry Class 12",
                                              "NCERT Exemplar Problems Biology Class 12"]),
]

NCERT = ["Mathematics", "Science", "English (Honeydew / First Flight)", "Hindi (Vasant / Kshitij)",
         "Social Science (History)", "Social Science (Geography)", "Physics (Part 1)", "Chemistry (Part 1)",
         "Biology", "Accountancy (Part 1)", "Business Studies", "Economics"]


def _isbn(n: int) -> str:
    body = f"97881{n:07d}"
    check = (10 - sum((3 if i % 2 else 1) * int(c) for i, c in enumerate(body)) % 10) % 10
    return f"{body[:3]}-{body[3:5]}-{body[5:9]}-{body[9:12]}-{check}"


def catalogue(rng) -> list[dict]:
    books, n = [], 0
    arrivals = [date(2024, 3, 25)] * 6 + [date(2024, 6, 14), date(2024, 11, 22), date(2025, 6, 13),
                                          date(2025, 11, 21), date(2026, 6, 12), date(2026, 11, 20)]
    for category, level, author, titles in SHELVES:
        for t in titles:
            n += 1
            popular = level in ("junior", "middle")
            books.append({"title": t, "author": author, "category": category, "level": level,
                          "isbn": _isbn(3700000 + n * 37),
                          "copies": rng.choice([3, 4, 5, 6, 8] if popular else [1, 2, 2, 3, 4]),
                          "added": rng.choice(arrivals)})
    # NCERT textbooks for reference, Class 1 to 12.
    for cls in range(1, 6):
        for subj in ("Mathematics (Math-Magic)", "English (Marigold)", "Hindi (Rimjhim)", "EVS (Looking Around)"):
            if cls < 3 and subj.startswith("EVS"):
                continue
            n += 1
            books.append({"title": f"NCERT {subj} - Textbook for Class {cls}", "author": "NCERT",
                          "category": "Reference", "level": "junior", "isbn": _isbn(3700000 + n * 37), "copies": 4,
                          "added": date(2024, 3, 25)})
    for cls in range(6, 13):
        for subj in NCERT:
            if cls < 11 and subj.startswith(("Physics", "Chemistry", "Biology", "Accountancy", "Business", "Economics")):
                continue
            if cls >= 11 and subj in ("Science", "Social Science (History)", "Social Science (Geography)",
                                      "Hindi (Vasant / Kshitij)", "English (Honeydew / First Flight)"):
                continue
            n += 1
            books.append({"title": f"NCERT {subj} - Textbook for Class {cls}", "author": "NCERT",
                          "category": "Reference", "level": "middle" if cls <= 8 else "senior",
                          "isbn": _isbn(3700000 + n * 37), "copies": 4, "added": date(2024, 3, 25)})
    return books
