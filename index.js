const express = require('express');
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
const cors = require('cors');
const app = express();
const port = process.env.PORT || 3000;
require('dotenv').config();
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);

app.use(cors());
app.use(express.json());

const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@cluster0.ikrarq7.mongodb.net/?retryWrites=true&w=majority&appName=Cluster0`;

const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
});

async function run() {
  try {
    const db = client.db("Lms_Project");
    const courseCollection = db.collection("courses");
    const userCollection = db.collection("users");
    const enrollmentCollection = db.collection("enrollments");
    const paymentCollection = db.collection("payments");

    //==================== USERS API ====================

    // Get all users
    app.get('/users', async (req, res) => {
      const users = await userCollection.find().toArray();
      res.send(users);
    });

    // Create or update user
    app.post('/users', async (req, res) => {
      try {
        const { email, name, role, photoURL, created_at, last_log_in } = req.body;

        const existingUser = await userCollection.findOne({ email });

        if (existingUser) {
          await userCollection.updateOne(
            { email },
            {
              $set: {
                last_log_in: new Date().toISOString(),
                name: name || existingUser.name,
                photoURL: photoURL || existingUser.photoURL,
              },
            }
          );

          return res.send({
            message: 'User updated successfully',
            user: { ...existingUser, last_log_in: new Date().toISOString() },
            isNewUser: false,
          });
        }

        const newUser = {
          email,
          name,
          role: role || 'user',
          photoURL: photoURL || null,
          created_at: created_at || new Date().toISOString(),
          last_log_in: last_log_in || new Date().toISOString(),
          status: 'active',
        };

        const result = await userCollection.insertOne(newUser);
        res.status(201).send({
          message: 'User created successfully',
          user: { ...newUser, _id: result.insertedId },
          isNewUser: true,
        });
      } catch (error) {
        console.error('Error in user creation:', error);
        res.status(500).send({
          error: 'Failed to create/update user',
          details: error.message,
        });
      }
    });

    // Get user by email
    app.get('/users/:email', async (req, res) => {
      try {
        const email = req.params.email;
        const user = await userCollection.findOne({ email });
        if (!user) return res.status(404).send({ error: 'User not found' });
        res.send(user);
      } catch (error) {
        res.status(500).send({ error: 'Failed to fetch user' });
      }
    });

    //==================== COURSES API ====================

    // Get all courses
    app.get('/courses', async (req, res) => {
      const courses = await courseCollection.find().toArray();
      res.send(courses);
    });

    // Get limited courses (for homepage)
    app.get('/coursesLimit', async (req, res) => {
      try {
        const limit = 3;
        const courses = await courseCollection.find().limit(limit).toArray();
        const total = await courseCollection.estimatedDocumentCount();
        res.status(200).send({ success: true, total, limit, courses });
      } catch (error) {
        console.error('Error fetching limited courses:', error);
        res.status(500).send({ success: false, message: 'Failed to fetch limited courses' });
      }
    });

    // Get single course by ID
    app.get('/courses/:id', async (req, res) => {
      const id = req.params.id;
      const query = { _id: new ObjectId(id) };
      const result = await courseCollection.findOne(query);
      res.send(result);
    });

    //==================== PAYMENT API ====================

    // ✅ Create Payment Intent
    app.post('/create-payment-intent', async (req, res) => {
      try {
        const { amountInCents } = req.body;

        if (!amountInCents || amountInCents <= 0) {
          return res.status(400).send({ error: 'Invalid payment amount.' });
        }

        const paymentIntent = await stripe.paymentIntents.create({
          amount: amountInCents,
          currency: 'usd',
          payment_method_types: ['card'],
        });

        res.send({
          clientSecret: paymentIntent.client_secret,
        });
      } catch (err) {
        console.error('Error creating payment intent:', err.message);
        res.status(500).send({ error: 'Failed to create payment intent.' });
      }
    });

    // ✅ Save successful payment + mark enrollment as paid
   app.post('/payments', async (req, res) => {
  try {
    const { courseId, email, amount, transactionId, paymentMethod, status } = req.body;

    if (!courseId || !email) {
      return res.status(400).send({ error: 'Missing courseId or email' });
    }

    const paymentDoc = {
      courseId,
      userEmail: email.toLowerCase(),
      amount,
      transactionId,
      paymentMethod,
      paymentStatus: status === 'succeeded' ? 'paid' : 'failed',
      enrolledAt: new Date(),
      updatedAt: new Date(),
    };

    const paymentResult = await paymentCollection.insertOne(paymentDoc);

    // ✅ Update enrollment or create new if not exists
    await enrollmentCollection.updateOne(
      { courseId, userEmail: email.toLowerCase() },
      {
        $set: {
          paymentStatus: 'paid',
          updatedAt: new Date(),
        },
        $setOnInsert: {
          enrolledAt: new Date(),
        },
      },
      { upsert: true }
    );

    res.send({ success: true, insertedId: paymentResult.insertedId });
  } catch (error) {
    console.error('Payment saving error:', error);
    res.status(500).send({ error: 'Failed to save payment information' });
  }
});


    // ✅ Get payment history by user (latest first)
    app.get('/payments/:email', async (req, res) => {
      try {
        const email = req.params.email;
        const payments = await paymentCollection
          .find({ userEmail: email })
          .sort({ createdAt: -1 })
          .toArray();

        res.send(payments);
      } catch (err) {
        console.error('Error fetching user payments:', err.message);
        res.status(500).send({ error: 'Failed to fetch user payment history.' });
      }
    });

    // ✅ Get all payments (admin - latest first)
    app.get('/payments', async (req, res) => {
      try {
        const payments = await paymentCollection
          .find()
          .sort({ createdAt: -1 })
          .toArray();

        res.send(payments);
      } catch (err) {
        console.error('Error fetching all payments:', err.message);
        res.status(500).send({ error: 'Failed to fetch all payments.' });
      }
    });
     

    // ==================== GET USER ENROLLED COURSES ====================
app.get('/my-enrolled-courses', async (req, res) => {
  try {
    const email = req.query.email?.toLowerCase();

    if (!email) {
      return res.status(400).send({ success: false, message: 'Email is required' });
    }

    console.log('Fetching paid enrollments for:', email);

    const paidEnrollments = await enrollmentCollection
      .find({ userEmail: email, paymentStatus: 'paid' })
      .sort({ enrolledAt: -1 })
      .toArray();

    console.log('Paid enrollments found:', paidEnrollments.length);

    if (paidEnrollments.length === 0) {
      return res.send({ success: true, data: [] });
    }

    const courseIds = paidEnrollments.map(e => new ObjectId(e.courseId));
    const courses = await courseCollection.find({ _id: { $in: courseIds } }).toArray();

    const merged = paidEnrollments.map(enroll => {
      const course = courses.find(c => c._id.toString() === enroll.courseId);
      return {
        ...enroll,
        courseTitle: course?.title || 'Untitled Course',
        thumbnail_url: course?.thumbnail_url || '/placeholder.jpg',
        instructor_name: course?.instructor_name || 'Unknown Instructor'
      };
    });

    res.send({ success: true, data: merged });
  } catch (error) {
    console.error('Error fetching enrolled courses:', error);
    res.status(500).send({ success: false, message: 'Failed to fetch enrolled courses' });
  }
});


    //==================== SERVER STATUS ====================
    await client.db("admin").command({ ping: 1 });
    console.log("✅ Connected to MongoDB successfully!");
  } finally {
    // Keep the connection open for API use
  }
}
run().catch(console.dir);

// Root route
app.get('/', (req, res) => {
  res.send('🚀 LMS Server is running!');
});

app.listen(port, () => {
  console.log(`✅ Server listening on port ${port}`);
});
